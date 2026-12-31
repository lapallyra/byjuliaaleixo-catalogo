import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Wrench,
  Lock,
  Tag,
  Save,
  Calculator,
  AlertTriangle,
  CheckCircle2,
  Gauge,
  Calendar,
  Activity,
} from "lucide-react";
import type {
  CompanyId,
  Equipment,
  EquipmentStatus,
  EquipmentUsageUnit,
  InsumoTaxonomy,
} from "@lapallyra/contracts";
import { OFFICIAL_COMPANY_ID, preserveOrDefaultCompanyId } from "@lapallyra/brand-tokens";
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import {
  AdminFormPageShell,
  AdminFormSection,
  AdminFormActions,
  focusFirstFormError,
} from "./AdminFormPageShell";
import { TaxonomyCombobox } from "./TaxonomyCombobox";
import {
  categoryMatchesTaxonomyScope,
  EMPTY_INSUMO_TAXONOMY,
  formatMeasureQuantity,
  formatUnitCost,
  getInsumoSubcategoriesForCategory,
  getSortedInsumoCategories,
  roundDecimalPrecision,
} from "@lapallyra/domain-rules";
import {
  calculateEquipmentMetrics,
  EQUIPMENT_STATUS_OPTIONS,
  EQUIPMENT_USAGE_UNIT_OPTIONS,
  getEquipmentUsageUnitMeta,
  normalizeEquipmentUsageUnit,
} from "@lapallyra/domain-rules";
import {
  createInsumoCategory,
  createInsumoSubcategory,
  subscribeToInsumoTaxonomy,
} from "../../services/insumoTaxonomyService";
import { formatCurrency, formatCurrencyPerUnit } from "@lapallyra/domain-rules";
import { asArray, asNumber, asString } from "@lapallyra/domain-rules";
import { NumericInput } from "../ui/NumericInput";

interface EquipmentFormModalProps {
  companyId?: CompanyId;
  editing: Partial<Equipment> | null;
  existingEquipments?: Equipment[];
  onClose: () => void;
  onSave: (data: Partial<Equipment>) => Promise<void>;
}

function parseLocaleDecimal(raw: string): number {
  const cleaned = String(raw || "").trim().replace(",", ".");
  if (!cleaned) return NaN;
  return Number(cleaned);
}

function toInputStr(val: number | undefined | null, fallback = ""): string {
  if (val === undefined || val === null || !Number.isFinite(val)) return fallback;
  return String(val);
}

export const EquipmentFormModal: React.FC<EquipmentFormModalProps> = ({
  editing,
  existingEquipments = [],
  onClose,
  onSave,
}) => {
  const orchestrator = useAdminOrchestrator();
  const formRef = useRef<HTMLFormElement>(null);
  const isEditing = Boolean(editing?.id);
  const existingCode = asString(editing?.code).trim();
  const safeExisting = useMemo(
    () => asArray<Equipment>(existingEquipments).filter(Boolean),
    [existingEquipments]
  );

  const [taxonomy, setTaxonomy] = useState<InsumoTaxonomy>(EMPTY_INSUMO_TAXONOMY);
  useEffect(() => {
    return subscribeToInsumoTaxonomy(setTaxonomy);
  }, []);

  const [name, setName] = useState(asString(editing?.name));
  const [brand, setBrand] = useState(asString(editing?.brand));
  const [model, setModel] = useState(asString(editing?.model));
  const [categoryId, setCategoryId] = useState(asString(editing?.categoryId));
  const [categoryName, setCategoryName] = useState(asString(editing?.category));
  const [subcategoryId, setSubcategoryId] = useState(asString(editing?.subcategoryId));
  const [subcategoryName, setSubcategoryName] = useState(asString(editing?.subcategory));

  const [status, setStatus] = useState<EquipmentStatus>(
    editing?.status === "em_manutencao" || editing?.status === "inoperante"
      ? editing.status
      : "disponivel"
  );
  const [usageUnit, setUsageUnit] = useState<EquipmentUsageUnit>(
    normalizeEquipmentUsageUnit(editing?.usageUnit || "impressoes")
  );
  const [acquisitionValueStr, setAcquisitionValueStr] = useState(
    isEditing || asNumber(editing?.acquisitionValue, 0) > 0
      ? toInputStr(asNumber(editing?.acquisitionValue, 0), "")
      : ""
  );
  const [residualValueStr, setResidualValueStr] = useState(
    asNumber(editing?.residualValue, 0) > 0
      ? toInputStr(asNumber(editing?.residualValue, 0), "0")
      : ""
  );
  const [acquisitionDate, setAcquisitionDate] = useState(asString(editing?.acquisitionDate));
  const [estimatedUsefulLifeStr, setEstimatedUsefulLifeStr] = useState(
    isEditing || asNumber(editing?.estimatedUsefulLife, 0) > 0
      ? toInputStr(asNumber(editing?.estimatedUsefulLife, 1000), "")
      : ""
  );
  const [accumulatedUsageStr, setAccumulatedUsageStr] = useState(
    toInputStr(asNumber(editing?.accumulatedUsage, 0), "0")
  );

  const [maintenanceEstimatedCostStr, setMaintenanceEstimatedCostStr] = useState(
    toInputStr(asNumber(editing?.maintenanceEstimatedCost, 0), "0")
  );
  const [maintenanceIntervalStr, setMaintenanceIntervalStr] = useState(
    toInputStr(asNumber(editing?.maintenanceInterval, 0), "0")
  );
  const [lastMaintenanceAt, setLastMaintenanceAt] = useState(
    asString(editing?.lastMaintenanceAt)
  );
  const [lastMaintenanceUsageStr, setLastMaintenanceUsageStr] = useState(
    toInputStr(asNumber(editing?.lastMaintenanceUsage, 0), "0")
  );
  const [nextMaintenanceAt, setNextMaintenanceAt] = useState(
    asString(editing?.nextMaintenanceAt)
  );
  const [notes, setNotes] = useState(asString(editing?.notes));

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);

  // Hydrate taxonomy names on edit if matched
  const hasHydratedTaxonomyRef = useRef(false);
  useEffect(() => {
    if (hasHydratedTaxonomyRef.current) return;
    if (!isEditing) {
      hasHydratedTaxonomyRef.current = true;
      return;
    }
    if (taxonomy.categories.length === 0 && taxonomy.subcategories.length === 0) {
      return;
    }
    hasHydratedTaxonomyRef.current = true;
    if (categoryId) {
      const cat = taxonomy.categories.find(
        (c) => c.id === categoryId && categoryMatchesTaxonomyScope(c, "equipamento", safeExisting)
      );
      if (cat) setCategoryName(cat.name);
    }
    if (subcategoryId) {
      const sub = taxonomy.subcategories.find((s) => s.id === subcategoryId);
      if (sub) setSubcategoryName(sub.name);
    }
  }, [isEditing, taxonomy, categoryId, subcategoryId, safeExisting]);

  const categoryOptions = useMemo(
    () =>
      getSortedInsumoCategories(taxonomy, {
        onlyActive: true,
        scope: "equipamento",
        existingItems: safeExisting,
        includeId:
          isEditing && editing?.categoryId && categoryId === editing.categoryId
            ? categoryId
            : null,
      }),
    [taxonomy, safeExisting, isEditing, editing?.categoryId, categoryId]
  );

  const subcategoryOptions = useMemo(
    () =>
      getInsumoSubcategoriesForCategory(taxonomy, categoryId || null, {
        onlyActive: true,
        scope: "equipamento",
        includeId:
          isEditing && editing?.subcategoryId && subcategoryId === editing.subcategoryId
            ? subcategoryId
            : null,
      }),
    [taxonomy, categoryId, isEditing, editing?.subcategoryId, subcategoryId]
  );

  const acquisitionValueNum =
    acquisitionValueStr.trim() === "" ? 0 : parseLocaleDecimal(acquisitionValueStr);
  const residualValueNum =
    residualValueStr.trim() === "" ? 0 : parseLocaleDecimal(residualValueStr);
  const estimatedUsefulLifeNum = parseLocaleDecimal(estimatedUsefulLifeStr);
  const accumulatedUsageNum =
    accumulatedUsageStr.trim() === "" ? 0 : parseLocaleDecimal(accumulatedUsageStr);
  const maintenanceCostNum =
    maintenanceEstimatedCostStr.trim() === ""
      ? 0
      : parseLocaleDecimal(maintenanceEstimatedCostStr);
  const maintenanceIntervalNum =
    maintenanceIntervalStr.trim() === "" ? 0 : parseLocaleDecimal(maintenanceIntervalStr);
  const lastMaintenanceUsageNum =
    lastMaintenanceUsageStr.trim() === "" ? 0 : parseLocaleDecimal(lastMaintenanceUsageStr);

  const metrics = useMemo(
    () =>
      calculateEquipmentMetrics({
        acquisitionValue: Number.isFinite(acquisitionValueNum) ? acquisitionValueNum : 0,
        residualValue: Number.isFinite(residualValueNum) ? residualValueNum : 0,
        estimatedUsefulLife: Number.isFinite(estimatedUsefulLifeNum)
          ? estimatedUsefulLifeNum
          : 0,
        accumulatedUsage: Number.isFinite(accumulatedUsageNum) ? accumulatedUsageNum : 0,
        maintenanceEstimatedCost: Number.isFinite(maintenanceCostNum)
          ? maintenanceCostNum
          : 0,
        maintenanceInterval: Number.isFinite(maintenanceIntervalNum)
          ? maintenanceIntervalNum
          : 0,
        lastMaintenanceUsage: Number.isFinite(lastMaintenanceUsageNum)
          ? lastMaintenanceUsageNum
          : 0,
        maintenanceHistory: editing?.maintenanceHistory,
        nextMaintenanceAt,
        usageUnit,
      }),
    [
      acquisitionValueNum,
      residualValueNum,
      estimatedUsefulLifeNum,
      accumulatedUsageNum,
      maintenanceCostNum,
      maintenanceIntervalNum,
      lastMaintenanceUsageNum,
      editing?.maintenanceHistory,
      nextMaintenanceAt,
      usageUnit,
    ]
  );

  const unitMeta = getEquipmentUsageUnitMeta(usageUnit);

  const clearError = (key: string) => {
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleCreateCategoryInline = async (newName: string) => {
    const created = await createInsumoCategory(newName, taxonomy, "equipamento");
    orchestrator.dispatchEvent({
      type: "FEEDBACK",
      message: `Categoria de equipamento "${created.name}" cadastrada com sucesso.`,
      priority: "MEDIUM",
      customerName: "",
      productName: "",
      companyId: OFFICIAL_COMPANY_ID,
      data: { success: true, title: "Categoria criada" },
    });
    return created;
  };

  const handleCreateSubcategoryInline = async (newName: string) => {
    if (!categoryId) {
      throw new Error("Selecione ou crie uma categoria de equipamento primeiro.");
    }
    const created = await createInsumoSubcategory(
      categoryId,
      newName,
      taxonomy,
      "equipamento"
    );
    orchestrator.dispatchEvent({
      type: "FEEDBACK",
      message: `Subcategoria de equipamento "${created.name}" cadastrada com sucesso.`,
      priority: "MEDIUM",
      customerName: "",
      productName: "",
      companyId: OFFICIAL_COMPANY_ID,
      data: { success: true, title: "Subcategoria criada" },
    });
    return created;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors: Record<string, string> = {};

    if (!name.trim()) {
      nextErrors.name = "Informe o nome do equipamento.";
    }
    if (!Number.isFinite(acquisitionValueNum) || acquisitionValueNum < 0) {
      nextErrors.acquisitionValue = "Informe um valor de aquisição válido.";
    }
    if (!Number.isFinite(residualValueNum) || residualValueNum < 0) {
      nextErrors.residualValue = "O valor residual não pode ser negativo.";
    } else if (
      Number.isFinite(acquisitionValueNum) &&
      residualValueNum > acquisitionValueNum
    ) {
      nextErrors.residualValue =
        "O valor residual não pode ser maior que o valor de aquisição.";
    }
    if (!Number.isFinite(estimatedUsefulLifeNum) || estimatedUsefulLifeNum <= 0) {
      nextErrors.estimatedUsefulLife = "A vida útil estimada deve ser maior que zero.";
    }
    if (!Number.isFinite(accumulatedUsageNum) || accumulatedUsageNum < 0) {
      nextErrors.accumulatedUsage = "A utilização acumulada não pode ser negativa.";
    }
    if (!Number.isFinite(maintenanceCostNum) || maintenanceCostNum < 0) {
      nextErrors.maintenanceEstimatedCost = "O valor estimado da manutenção não pode ser negativo.";
    }
    if (!Number.isFinite(maintenanceIntervalNum) || maintenanceIntervalNum < 0) {
      nextErrors.maintenanceInterval = "O intervalo entre manutenções não pode ser negativo.";
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: Object.values(nextErrors)[0],
        priority: "HIGH",
        customerName: "",
        productName: "",
        companyId: OFFICIAL_COMPANY_ID,
        data: { success: false, title: "Verifique os campos" },
      });
      requestAnimationFrame(() => focusFirstFormError(formRef.current));
      return;
    }

    setErrors({});
    setIsSaving(true);
    try {
      const payload: Partial<Equipment> = {
        ...(isEditing ? editing : {}),
        name: name.trim(),
        brand: brand.trim(),
        model: model.trim(),
        category: categoryName.trim(),
        categoryId: categoryId || "",
        subcategory: subcategoryName.trim(),
        subcategoryId: subcategoryId || "",
        status,
        usageUnit,
        acquisitionValue: roundDecimalPrecision(acquisitionValueNum, 2),
        residualValue: roundDecimalPrecision(
          Math.min(acquisitionValueNum, Math.max(0, residualValueNum)),
          2
        ),
        acquisitionDate: acquisitionDate.trim(),
        estimatedUsefulLife: roundDecimalPrecision(estimatedUsefulLifeNum, 4),
        accumulatedUsage: roundDecimalPrecision(accumulatedUsageNum, 4),
        wearRatePerUnit: metrics.wearRatePerUnit,
        maintenanceEstimatedCost: roundDecimalPrecision(maintenanceCostNum, 2),
        maintenanceInterval: roundDecimalPrecision(maintenanceIntervalNum, 4),
        lastMaintenanceAt: lastMaintenanceAt.trim(),
        lastMaintenanceUsage: roundDecimalPrecision(
          Number.isFinite(lastMaintenanceUsageNum) ? lastMaintenanceUsageNum : 0,
          4
        ),
        nextMaintenanceAt: nextMaintenanceAt.trim(),
        nextMaintenanceUsage:
          metrics.nextMaintenanceUsage !== null ? metrics.nextMaintenanceUsage : undefined,
        maintenanceRatePerUnit: metrics.maintenanceRatePerUnit,
        notes: notes.trim(),
        isActive: editing?.isActive ?? true,
        companyId: isEditing
          ? preserveOrDefaultCompanyId(editing?.companyId)
          : OFFICIAL_COMPANY_ID,
      };

      if (existingCode) {
        payload.code = existingCode;
      } else {
        delete payload.code;
      }

      await onSave(payload);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AdminFormPageShell
      title={isEditing ? "Editar equipamento" : "Novo equipamento"}
      backLabel="Voltar"
      icon={<Wrench size={18} strokeWidth={1.75} />}
      onBack={onClose}
      headerRight={
        <span className="hidden sm:inline-flex items-center gap-1.5 h-[32px] px-3 rounded-[10px] border border-slate-200/80 bg-slate-50/80 text-[12px] font-mono font-medium text-[#475569] whitespace-nowrap">
          {existingCode ? (
            <>
              <Tag size={13} className="text-[#0F2C59]" />
              {existingCode}
            </>
          ) : (
            <>
              <Lock size={12} className="text-[#64748B]" />
              EQP-XXXX automático
            </>
          )}
        </span>
      }
    >
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        className="w-full flex flex-col"
      >
        {/* 1. IDENTIFICAÇÃO E CLASSIFICAÇÃO */}
        <AdminFormSection
          title="Identificação do equipamento"
          icon={<Wrench size={16} strokeWidth={1.75} />}
          tint="rose"
        >
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 sm:gap-3">
            <div className="md:col-span-6">
              <label htmlFor="input-eq-name" className="admin-form-label">
                Nome do equipamento <span className="text-rose-500">*</span>
              </label>
              <input
                id="input-eq-name"
                type="text"
                required
                maxLength={160}
                aria-invalid={Boolean(errors.name)}
                placeholder="Ex: Impressora Epson L3250, Plotter Silhouette Cameo 5, Prensa Térmica..."
                value={name}
                onChange={(e) => {
                  clearError("name");
                  setName(e.target.value);
                }}
                className={`admin-form-input ${errors.name ? "admin-form-input-error" : ""}`}
              />
              {errors.name && (
                <p className="text-[12px] text-rose-600 mt-1">{errors.name}</p>
              )}
            </div>

            <div className="md:col-span-3">
              <label htmlFor="input-eq-brand" className="admin-form-label">
                Marca
              </label>
              <input
                id="input-eq-brand"
                type="text"
                maxLength={100}
                placeholder="Ex: Epson, Silhouette, Brother"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                className="admin-form-input"
              />
            </div>

            <div className="md:col-span-3">
              <label htmlFor="input-eq-model" className="admin-form-label">
                Modelo
              </label>
              <input
                id="input-eq-model"
                type="text"
                maxLength={100}
                placeholder="Ex: EcoTank L3250 / Cameo 5"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="admin-form-input"
              />
            </div>

            <div className="md:col-span-3">
              <TaxonomyCombobox
                id="input-eq-category"
                label="Categoria de equipamento"
                options={categoryOptions}
                selectedId={categoryId || null}
                selectedName={categoryName}
                placeholder="Selecione ou crie..."
                createPlaceholder="Ex: Impressoras, Plotters, Prensas..."
                createButtonTitle="Nova categoria de equipamento"
                onSelect={(opt) => {
                  if (!opt) {
                    setCategoryId("");
                    setCategoryName("");
                    setSubcategoryId("");
                    setSubcategoryName("");
                    return;
                  }
                  const changed = opt.id !== categoryId;
                  setCategoryId(opt.id);
                  setCategoryName(opt.name);
                  if (changed) {
                    setSubcategoryId("");
                    setSubcategoryName("");
                  }
                }}
                onCreate={handleCreateCategoryInline}
              />
            </div>

            <div className="md:col-span-3">
              <TaxonomyCombobox
                id="input-eq-subcategory"
                label="Subcategoria de equipamento"
                options={subcategoryOptions}
                selectedId={subcategoryId || null}
                selectedName={subcategoryName}
                placeholder="Selecione ou crie..."
                disabled={!categoryId}
                disabledHint="Selecione a categoria primeiro"
                createPlaceholder="Ex: Sublimação, Corte, Laser..."
                createButtonTitle="Nova subcategoria de equipamento"
                onSelect={(opt) => {
                  if (!opt) {
                    setSubcategoryId("");
                    setSubcategoryName("");
                    return;
                  }
                  setSubcategoryId(opt.id);
                  setSubcategoryName(opt.name);
                }}
                onCreate={handleCreateSubcategoryInline}
              />
            </div>

            <div className="md:col-span-3">
              <label htmlFor="input-eq-status" className="admin-form-label">
                Status operacional
              </label>
              <select
                id="input-eq-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as EquipmentStatus)}
                className="admin-form-select"
              >
                {EQUIPMENT_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <label htmlFor="input-eq-code" className="admin-form-label">
                Código interno automático
              </label>
              <div
                id="input-eq-code"
                className="h-[42px] px-3.5 rounded-[12px] border border-slate-200/85 bg-slate-50/85 flex items-center justify-between gap-2 text-[13px] text-[#475569]"
              >
                {existingCode ? (
                  <span className="font-mono font-semibold text-[#1E293B]">
                    {existingCode}
                  </span>
                ) : (
                  <span className="text-[#64748B] truncate">
                    Gerado ao salvar (EQP-XXXX)
                  </span>
                )}
                <Lock size={13} className="text-[#94A3B8] shrink-0" />
              </div>
            </div>
          </div>
        </AdminFormSection>

        {/* 2. AQUISIÇÃO, VIDA ÚTIL E TAXA DE DESGASTE */}
        <AdminFormSection
          title="Aquisição, vida útil e desgaste"
          icon={<Gauge size={16} strokeWidth={1.75} />}
          tint="sky"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 sm:gap-3">
            <div className="lg:col-span-2">
              <label htmlFor="input-eq-acq-val" className="admin-form-label">
                Valor de aquisição (R$) <span className="text-rose-500">*</span>
              </label>
              <NumericInput
                id="input-eq-acq-val"
                step="0.01"
                min="0"
                aria-invalid={Boolean(errors.acquisitionValue)}
                placeholder="Ex: 1500,00"
                value={acquisitionValueStr}
                onChange={(e) => {
                  clearError("acquisitionValue");
                  clearError("residualValue");
                  setAcquisitionValueStr(e.target.value);
                }}
                className={`admin-form-input tabular-nums ${
                  errors.acquisitionValue ? "admin-form-input-error" : ""
                }`}
              />
              {errors.acquisitionValue && (
                <p className="text-[12px] text-rose-600 mt-1">{errors.acquisitionValue}</p>
              )}
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="input-eq-residual-val" className="admin-form-label">
                Valor residual (R$)
              </label>
              <NumericInput
                id="input-eq-residual-val"
                step="0.01"
                min="0"
                aria-invalid={Boolean(errors.residualValue)}
                placeholder="0,00 (opcional)"
                value={residualValueStr}
                onChange={(e) => {
                  clearError("residualValue");
                  setResidualValueStr(e.target.value);
                }}
                className={`admin-form-input tabular-nums ${
                  errors.residualValue ? "admin-form-input-error" : ""
                }`}
              />
              {errors.residualValue && (
                <p className="text-[12px] text-rose-600 mt-1">{errors.residualValue}</p>
              )}
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="input-eq-acq-date" className="admin-form-label">
                Data da aquisição
              </label>
              <input
                id="input-eq-acq-date"
                type="date"
                value={acquisitionDate}
                onChange={(e) => setAcquisitionDate(e.target.value)}
                className="admin-form-input tabular-nums"
              />
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="input-eq-useful-life" className="admin-form-label">
                Vida útil estimada <span className="text-rose-500">*</span>
              </label>
              <NumericInput
                id="input-eq-useful-life"
                step="any"
                min="0.0001"
                required
                aria-invalid={Boolean(errors.estimatedUsefulLife)}
                placeholder="Ex: 50000"
                value={estimatedUsefulLifeStr}
                onChange={(e) => {
                  clearError("estimatedUsefulLife");
                  setEstimatedUsefulLifeStr(e.target.value);
                }}
                className={`admin-form-input tabular-nums ${
                  errors.estimatedUsefulLife ? "admin-form-input-error" : ""
                }`}
              />
              {errors.estimatedUsefulLife && (
                <p className="text-[12px] text-rose-600 mt-1">
                  {errors.estimatedUsefulLife}
                </p>
              )}
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="input-eq-unit" className="admin-form-label">
                Unidade de utilização
              </label>
              <select
                id="input-eq-unit"
                value={usageUnit}
                onChange={(e) => setUsageUnit(e.target.value as EquipmentUsageUnit)}
                className="admin-form-select"
              >
                {EQUIPMENT_USAGE_UNIT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="input-eq-acc-usage" className="admin-form-label">
                Uso acumulado ({unitMeta.shortLabel})
              </label>
              <NumericInput
                id="input-eq-acc-usage"
                step="any"
                min="0"
                aria-invalid={Boolean(errors.accumulatedUsage)}
                value={accumulatedUsageStr}
                onChange={(e) => {
                  clearError("accumulatedUsage");
                  setAccumulatedUsageStr(e.target.value);
                }}
                className={`admin-form-input tabular-nums ${
                  errors.accumulatedUsage ? "admin-form-input-error" : ""
                }`}
              />
              {errors.accumulatedUsage && (
                <p className="text-[12px] text-rose-600 mt-1">{errors.accumulatedUsage}</p>
              )}
            </div>
          </div>

          {/* Live wear metrics strip */}
          <div className="mt-3 p-3 rounded-[12px] border border-slate-200/80 bg-white/85 grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
            <div className="flex flex-col gap-0.5">
              <span className="text-[12px] font-medium text-[#64748B] flex items-center gap-1.5">
                <Calculator size={13} className="text-[#0F2C59]" />
                Taxa de desgaste automática
              </span>
              <span className="text-[16px] font-semibold text-[#0F2C59] font-mono tabular-nums">
                {formatCurrencyPerUnit(metrics.wearRatePerUnit, unitMeta.shortLabel)}
              </span>
              <span className="text-[12px] text-[#64748B] tabular-nums">
                {metrics.residualValue > 0
                  ? `(Aquisição − Residual = ${formatCurrency(metrics.depreciableBase)}) ÷ Vida útil`
                  : "Valor de aquisição ÷ Vida útil estimada"}
              </span>
            </div>

            <div className="flex flex-col gap-0.5 sm:border-l sm:border-slate-200/75 sm:pl-3">
              <span className="text-[12px] font-medium text-[#64748B]">
                Vida útil restante
              </span>
              <span className="text-[15px] font-semibold text-[#1B2537] font-mono tabular-nums">
                {formatMeasureQuantity(metrics.remainingUsefulLife)} {unitMeta.shortLabel}
              </span>
              <span className="text-[12px] text-[#64748B] tabular-nums">
                {metrics.usefulLifeUsedPercent}% já utilizado
              </span>
            </div>

            <div className="flex flex-col gap-0.5 sm:border-l sm:border-slate-200/75 sm:pl-3">
              <span className="text-[12px] font-medium text-[#64748B]">
                Desgaste já amortizado
              </span>
              <span className="text-[15px] font-semibold text-[#1B2537] font-mono tabular-nums">
                {formatCurrency(metrics.amortizedWearValue)}
              </span>
              <span className="text-[12px] text-[#64748B]">
                Limitado à base depreciável ({formatCurrency(metrics.depreciableBase)})
              </span>
            </div>
          </div>
        </AdminFormSection>

        {/* 3. CONTROLE DE MANUTENÇÃO */}
        <AdminFormSection
          title="Controle de manutenção"
          icon={<Activity size={16} strokeWidth={1.75} />}
          tint="lilac"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 sm:gap-3">
            <div className="lg:col-span-3">
              <label htmlFor="input-eq-maint-cost" className="admin-form-label">
                Valor estimado da manutenção (R$)
              </label>
              <NumericInput
                id="input-eq-maint-cost"
                step="0.01"
                min="0"
                aria-invalid={Boolean(errors.maintenanceEstimatedCost)}
                placeholder="Ex: 250,00"
                value={maintenanceEstimatedCostStr}
                onChange={(e) => {
                  clearError("maintenanceEstimatedCost");
                  setMaintenanceEstimatedCostStr(e.target.value);
                }}
                className="admin-form-input tabular-nums"
              />
            </div>

            <div className="lg:col-span-3">
              <label htmlFor="input-eq-maint-interval" className="admin-form-label">
                Intervalo entre manutenções ({unitMeta.shortLabel})
              </label>
              <NumericInput
                id="input-eq-maint-interval"
                step="any"
                min="0"
                aria-invalid={Boolean(errors.maintenanceInterval)}
                placeholder="Ex: 2500"
                value={maintenanceIntervalStr}
                onChange={(e) => {
                  clearError("maintenanceInterval");
                  setMaintenanceIntervalStr(e.target.value);
                }}
                className="admin-form-input tabular-nums"
              />
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="input-eq-last-maint-date" className="admin-form-label flex items-center gap-1">
                <Calendar size={12} className="text-[#64748B]" />
                Última manutenção
              </label>
              <input
                id="input-eq-last-maint-date"
                type="date"
                value={lastMaintenanceAt}
                onChange={(e) => setLastMaintenanceAt(e.target.value)}
                className="admin-form-input tabular-nums"
              />
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="input-eq-last-maint-usage" className="admin-form-label">
                Uso na última ({unitMeta.shortLabel})
              </label>
              <NumericInput
                id="input-eq-last-maint-usage"
                step="any"
                min="0"
                value={lastMaintenanceUsageStr}
                onChange={(e) => setLastMaintenanceUsageStr(e.target.value)}
                className="admin-form-input tabular-nums"
              />
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="input-eq-next-maint-date" className="admin-form-label flex items-center gap-1">
                <Calendar size={12} className="text-[#64748B]" />
                Próxima prevista
              </label>
              <input
                id="input-eq-next-maint-date"
                type="date"
                value={nextMaintenanceAt}
                onChange={(e) => setNextMaintenanceAt(e.target.value)}
                className="admin-form-input tabular-nums"
              />
            </div>

            <div className="lg:col-span-12">
              <label htmlFor="input-eq-notes" className="admin-form-label">
                Observações técnicas / cuidados operacionais
              </label>
              <input
                id="input-eq-notes"
                type="text"
                maxLength={500}
                placeholder="Ex: Limpeza de cabeçote a cada 500 impressões; usar somente tinta sublimática..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="admin-form-input"
              />
            </div>
          </div>

          <div className="mt-3 p-3 rounded-[12px] border border-slate-200/80 bg-white/85 grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
            <div className="flex flex-col gap-0.5">
              <span className="text-[12px] font-medium text-[#64748B]">
                Taxa de manutenção por {unitMeta.singularLabel}
              </span>
              <span className="text-[15px] font-semibold text-[#0F2C59] font-mono tabular-nums">
                {formatCurrencyPerUnit(metrics.maintenanceRatePerUnit, unitMeta.shortLabel)}
              </span>
              <span className="text-[12px] text-[#64748B]">
                {metrics.maintenanceRateSource === "historico"
                  ? `Baseado no histórico (${metrics.registeredMaintenanceCount} ${
                      metrics.registeredMaintenanceCount === 1 ? "registro" : "registros"
                    } • ${formatCurrency(metrics.registeredMaintenanceTotal)})`
                  : metrics.registeredMaintenanceTotal > 0
                  ? `Valor estimado ÷ Intervalo • Realizado: ${formatCurrency(
                      metrics.registeredMaintenanceTotal
                    )}`
                  : "Valor estimado ÷ Intervalo previsto"}
              </span>
            </div>

            <div className="flex flex-col gap-0.5 sm:border-l sm:border-slate-200/75 sm:pl-3">
              <span className="text-[12px] font-medium text-[#64748B]">
                Custo operacional combinado (Equipamento)
              </span>
              <span className="text-[15px] font-semibold text-[#1B2537] font-mono tabular-nums">
                {formatCurrencyPerUnit(metrics.totalRatePerUnit, unitMeta.shortLabel)}
              </span>
              <span className="text-[12px] text-[#64748B]">
                Desgaste + manutenção (sem insumos consumíveis)
              </span>
            </div>

            <div className="flex flex-col gap-0.5 sm:border-l sm:border-slate-200/75 sm:pl-3">
              <span className="text-[12px] font-medium text-[#64748B]">
                Alerta preventivo
              </span>
              {metrics.maintenanceAlertLevel === "ok" ? (
                <span className="text-[13px] font-semibold text-emerald-700 flex items-center gap-1.5 mt-0.5">
                  <CheckCircle2 size={14} />
                  {metrics.nextMaintenanceUsage !== null
                    ? `Faltam ${formatMeasureQuantity(
                        Math.max(0, metrics.remainingBeforeMaintenance || 0)
                      )} ${unitMeta.shortLabel}`
                    : "Em dia"}
                </span>
              ) : (
                <span
                  className={`text-[13px] font-semibold flex items-center gap-1.5 mt-0.5 ${
                    metrics.maintenanceAlertLevel === "overdue"
                      ? "text-rose-700"
                      : "text-amber-700"
                  }`}
                >
                  <AlertTriangle size={14} />
                  {metrics.maintenanceAlertMessage}
                </span>
              )}
              {metrics.nextMaintenanceUsage !== null && (
                <span className="text-[12px] text-[#64748B] tabular-nums">
                  Alvo no contador: {formatMeasureQuantity(metrics.nextMaintenanceUsage)}{" "}
                  {unitMeta.shortLabel}
                </span>
              )}
            </div>
          </div>
        </AdminFormSection>

        <AdminFormActions
          onCancel={onClose}
          cancelLabel="Cancelar"
          submitLabel={isEditing ? "Salvar alterações" : "Salvar equipamento"}
          savingLabel="Salvando..."
          isSaving={isSaving}
          submitIcon={<Save size={16} />}
          leftSlot={
            <span className="text-[12px] text-[#64748B]">
              Custos só são aplicados aos produtos e serviços explicitamente vinculados.
            </span>
          }
        />
      </form>
    </AdminFormPageShell>
  );
};
