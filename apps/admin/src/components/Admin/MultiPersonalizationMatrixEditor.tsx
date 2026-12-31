import React, { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Image as ImageIcon,
  Layers,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type {
  CheckoutAddon,
  OrderItemPersonalizationDef,
  OrderItemPersonalizationEntryValue,
  OrderItemUnitEntry,
  PersonalizationApplicationMode,
  PersonalizationChargeMode,
  PersonalizationFieldType,
  Product,
} from "@lapallyra/contracts";
import {
  applyNamesListToUnits,
  applySharedValueToUnits,
  computeMultiPersonalizationSummary,
  createDefFromCatalogAddon,
  createMultiPersonalizationId,
  ensureOrderItemUnits,
  formatCurrency,
  getChargeModeLabel,
  isEntryValueFilled,
  parsePastedPersonalizationNames,
  personalizationDefHasData,
  seedMultiPersonalizationsFromProduct,
  unitHasFilledPersonalizations,
} from "@lapallyra/domain-rules";
import { appAlert, appConfirm } from "../AppDialogProvider";
import { processAdminImage } from "../../services/firebaseStorageService";
import { uploadPersonalizationImage } from "../../utils/personalizationFiles";

interface MultiPersonalizationMatrixEditorProps {
  item: Partial<Product> & {
    quantity: number;
    selectedVariation?: string;
    selectedVariations?: Record<string, string>;
    personalizationUnits?: OrderItemUnitEntry[];
    multiPersonalizations?: OrderItemPersonalizationDef[];
  };
  availableAddons: CheckoutAddon[];
  onChange: (next: {
    personalizationUnits: OrderItemUnitEntry[];
    multiPersonalizations: OrderItemPersonalizationDef[];
    nextQuantity?: number;
  }) => void;
  title?: string;
}

export const MultiPersonalizationMatrixEditor: React.FC<
  MultiPersonalizationMatrixEditorProps
> = ({ item, availableAddons, onChange, title = "Múltiplas Personalizações por Unidade" }) => {
  const safeQty = Math.max(1, Math.floor(Number(item.quantity) || 1));
  const units = useMemo(
    () => ensureOrderItemUnits(item.personalizationUnits, safeQty, item),
    [item.personalizationUnits, safeQty, item.selectedVariation, item.selectedVariations]
  );
  const defs = useMemo(
    () => (Array.isArray(item.multiPersonalizations) ? item.multiPersonalizations : []),
    [item.multiPersonalizations]
  );
  const summary = useMemo(
    () => computeMultiPersonalizationSummary(defs, units),
    [defs, units]
  );

  const [expanded, setExpanded] = useState(defs.length > 0);
  const [selectedUnitIds, setSelectedUnitIds] = useState<string[]>([]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [newFieldType, setNewFieldType] = useState<PersonalizationFieldType>("text");
  const [newMode, setNewMode] = useState<PersonalizationApplicationMode>("individual");
  const [newChargeMode, setNewChargeMode] = useState<PersonalizationChargeMode>("included");
  const [newUnitPrice, setNewUnitPrice] = useState("0");
  const [pasteTargetDefId, setPasteTargetDefId] = useState<string | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [addonToAddId, setAddonToAddId] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingUploadTargetRef = useRef<{ defId: string; unitId?: string } | null>(null);

  const emit = (
    nextDefs: OrderItemPersonalizationDef[],
    nextUnits: OrderItemUnitEntry[] = units,
    nextQuantity?: number
  ) => {
    onChange({
      personalizationUnits: nextUnits,
      multiPersonalizations: nextDefs,
      ...(typeof nextQuantity === "number" ? { nextQuantity } : {}),
    });
  };

  const validSelectedIds = useMemo(() => {
    const valid = new Set(units.map((u) => u.id));
    return selectedUnitIds.filter((id) => valid.has(id));
  }, [selectedUnitIds, units]);

  const toggleSelectUnit = (unitId: string) => {
    setSelectedUnitIds((prev) =>
      prev.includes(unitId) ? prev.filter((id) => id !== unitId) : [...prev, unitId]
    );
  };

  const selectAllUnits = () => setSelectedUnitIds(units.map((u) => u.id));
  const clearSelection = () => setSelectedUnitIds([]);
  const invertSelection = () => {
    const set = new Set(validSelectedIds);
    setSelectedUnitIds(units.filter((u) => !set.has(u.id)).map((u) => u.id));
  };

  const handleSeedFromProduct = () => {
    const seeded = seedMultiPersonalizationsFromProduct(item, defs);
    if (seeded.length === defs.length) {
      appAlert("Todas as personalizações do produto já foram importadas para a tabela.");
      return;
    }
    setExpanded(true);
    emit(seeded);
  };

  const handleAddPersonalization = () => {
    const label = newLabel.trim();
    if (!label) {
      appAlert("Informe o nome da personalização (ex.: Nome individual, Mascote, Logomarca).");
      return;
    }
    const fieldKey = label
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "");
    const parsedPrice = Math.max(0, Number(newUnitPrice.replace(",", ".")) || 0);
    const isIncluded = newChargeMode === "included" || parsedPrice === 0;

    const nextDef: OrderItemPersonalizationDef = {
      id: createMultiPersonalizationId("pers"),
      kind: "personalization",
      fieldKey: `${fieldKey || "campo"}_${defs.length + 1}`,
      label,
      fieldType: newFieldType,
      applicationMode: newMode,
      isIncludedInProduct: isIncluded,
      chargeMode: isIncluded ? "included" : newChargeMode,
      unitPrice: isIncluded ? 0 : parsedPrice,
      selectedUnitIds: newMode === "selected_units" ? [...validSelectedIds] : [],
      unitValues: {},
      displayOrder: defs.length,
    };

    emit([...defs, nextDef]);
    setNewLabel("");
    setNewUnitPrice("0");
    setShowAddForm(false);
    setExpanded(true);
  };

  const handleAddCatalogAddon = () => {
    if (!addonToAddId) return;
    const found = availableAddons.find((a) => a.id === addonToAddId);
    if (!found) return;
    const mode: PersonalizationApplicationMode =
      validSelectedIds.length > 0 && validSelectedIds.length < units.length
        ? "selected_units"
        : "all_units";
    const nextDef = createDefFromCatalogAddon(found, mode, validSelectedIds);
    nextDef.displayOrder = defs.length;
    emit([...defs, nextDef]);
    setAddonToAddId("");
    setExpanded(true);
  };

  const handleRemoveDef = async (def: OrderItemPersonalizationDef) => {
    if (personalizationDefHasData(def)) {
      const ok = await appConfirm({
        title: "Remover personalização?",
        message: `A coluna "${def.label}" já possui dados ou seleções preenchidas. Deseja remover mesmo assim?`,
        confirmLabel: "Remover coluna",
        cancelLabel: "Cancelar",
      });
      if (!ok) return;
    }
    emit(defs.filter((d) => d.id !== def.id));
  };

  const handleModeChange = (
    def: OrderItemPersonalizationDef,
    mode: PersonalizationApplicationMode
  ) => {
    const nextSelected =
      mode === "selected_units"
        ? Array.isArray(def.selectedUnitIds) && def.selectedUnitIds.length > 0
          ? def.selectedUnitIds
          : validSelectedIds.length > 0
            ? validSelectedIds
            : units.map((u) => u.id)
        : def.selectedUnitIds;
    emit(
      defs.map((d) =>
        d.id === def.id
          ? {
              ...d,
              applicationMode: mode,
              selectedUnitIds: nextSelected,
            }
          : d
      )
    );
  };

  const handleToggleUnitInDef = (def: OrderItemPersonalizationDef, unitId: string) => {
    if (def.applicationMode === "individual" && def.kind === "addon") {
      const cur = def.unitValues?.[unitId]?.enabled === true;
      emit(
        defs.map((d) =>
          d.id === def.id
            ? {
                ...d,
                unitValues: {
                  ...(d.unitValues || {}),
                  [unitId]: { ...(d.unitValues?.[unitId] || {}), enabled: !cur },
                },
              }
            : d
        )
      );
      return;
    }

    const current = new Set(Array.isArray(def.selectedUnitIds) ? def.selectedUnitIds : []);
    if (current.has(unitId)) current.delete(unitId);
    else current.add(unitId);
    emit(
      defs.map((d) =>
        d.id === def.id ? { ...d, selectedUnitIds: Array.from(current) } : d
      )
    );
  };

  const handleApplySelectedGroupToDef = (def: OrderItemPersonalizationDef) => {
    if (validSelectedIds.length === 0) {
      appAlert("Marque ao menos uma unidade na primeira coluna para aplicar em grupo.");
      return;
    }
    emit(
      defs.map((d) => {
        if (d.id !== def.id) return d;
        if (d.applicationMode === "individual" && d.kind === "addon") {
          return applySharedValueToUnits(d, { enabled: true }, validSelectedIds);
        }
        return {
          ...d,
          applicationMode: "selected_units",
          selectedUnitIds: Array.from(
            new Set([...(Array.isArray(d.selectedUnitIds) ? d.selectedUnitIds : []), ...validSelectedIds])
          ),
        };
      })
    );
  };

  const handleUnitValueChange = (
    defId: string,
    unitId: string,
    patch: Partial<OrderItemPersonalizationEntryValue>
  ) => {
    emit(
      defs.map((d) =>
        d.id === defId
          ? {
              ...d,
              unitValues: {
                ...(d.unitValues || {}),
                [unitId]: {
                  ...(d.unitValues?.[unitId] || {}),
                  ...patch,
                },
              },
            }
          : d
      )
    );
  };

  const handleSharedTextChange = (defId: string, text: string) => {
    emit(defs.map((d) => (d.id === defId ? { ...d, sharedTextValue: text } : d)));
  };

  const handleApplyPasteList = () => {
    if (!pasteTargetDefId) return;
    const names = parsePastedPersonalizationNames(pasteText);
    if (names.length === 0) {
      appAlert("Cole ao menos um nome ou texto (um por linha ou separados por vírgula).");
      return;
    }
    const targetDef = defs.find((d) => d.id === pasteTargetDefId);
    if (!targetDef) return;

    const updatedUnits = ensureOrderItemUnits(units, Math.max(units.length, names.length), item);
    const updatedDef = applyNamesListToUnits(updatedUnits, targetDef, names, 0);
    emit(
      defs.map((d) => (d.id === pasteTargetDefId ? updatedDef : d)),
      updatedUnits,
      updatedUnits.length !== units.length ? updatedUnits.length : undefined
    );
    setPasteTargetDefId(null);
    setPasteText("");
  };

  const triggerImageUpload = (defId: string, unitId?: string) => {
    pendingUploadTargetRef.current = { defId, unitId };
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
      fileInputRef.current.click();
    }
  };

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    const target = pendingUploadTargetRef.current;
    pendingUploadTargetRef.current = null;
    if (!file || !target) return;

    const key = `${target.defId}:${target.unitId || "shared"}`;
    setUploadingKey(key);
    try {
      const processed = await processAdminImage(file, {
        purpose: "personalization",
        maxWidthOrHeight: 1600,
        allowWebpConversion: false,
      });
      const uploaded = await uploadPersonalizationImage(processed.file);

      if (target.unitId) {
        handleUnitValueChange(target.defId, target.unitId, {
          fileRef: uploaded.ref,
          fileUrl: uploaded.previewUrl,
          fileName: processed.file.name,
          hasAlpha: processed.hasAlpha,
        });
      } else {
        emit(
          defs.map((d) =>
            d.id === target.defId
              ? {
                  ...d,
                  sharedFileRef: uploaded.ref,
                  sharedFileUrl: uploaded.previewUrl,
                  sharedFileName: processed.file.name,
                  sharedHasAlpha: processed.hasAlpha,
                }
              : d
          )
        );
      }
    } catch (err: any) {
      appAlert(err?.message || "Falha ao enviar imagem de personalização.");
    } finally {
      setUploadingKey(null);
    }
  };

  const handleUpdateUnitMeta = (
    unitId: string,
    patch: Partial<Pick<OrderItemUnitEntry, "label" | "color" | "model" | "variationLabel">>
  ) => {
    const nextUnits = units.map((u) => (u.id === unitId ? { ...u, ...patch } : u));
    emit(defs, nextUnits);
  };

  const handleRemoveUnit = async (unit: OrderItemUnitEntry) => {
    if (units.length <= 1) {
      appAlert("O item precisa manter pelo menos 1 unidade.");
      return;
    }
    if (unitHasFilledPersonalizations(unit.id, defs)) {
      const ok = await appConfirm({
        title: `Remover Unidade #${unit.unitIndex}?`,
        message: `A unidade #${unit.unitIndex} (${unit.label || "sem nome"}) já possui personalizações preenchidas. Confirma a remoção?`,
        confirmLabel: "Remover unidade",
        cancelLabel: "Cancelar",
      });
      if (!ok) return;
    }

    const remaining = units
      .filter((u) => u.id !== unit.id)
      .map((u, idx) => ({
        ...u,
        unitIndex: idx + 1,
        unitCode: `UN-${String(idx + 1).padStart(2, "0")}`,
      }));

    const cleanedDefs = defs.map((def) => {
      const nextUnitValues = { ...(def.unitValues || {}) };
      delete nextUnitValues[unit.id];
      const nextSelected = Array.isArray(def.selectedUnitIds)
        ? def.selectedUnitIds.filter((id) => id !== unit.id)
        : undefined;
      return {
        ...def,
        unitValues: nextUnitValues,
        ...(nextSelected ? { selectedUnitIds: nextSelected } : {}),
      };
    });

    setSelectedUnitIds((prev) => prev.filter((id) => id !== unit.id));
    emit(cleanedDefs, remaining, remaining.length);
  };

  const hasProductSettings =
    Array.isArray(item.personalizationSettings) && item.personalizationSettings.length > 0;

  return (
    <div className="mt-3 rounded-xl border border-[#D4AF37]/40 bg-[#FCF9F3] p-2.5 text-[#1B2537]">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={handleFileSelected}
      />

      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="flex items-center gap-2 text-left"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0F2C59] text-[#D4AF37]">
            <Layers className="h-3.5 w-3.5" />
          </span>
          <div className="flex items-center gap-2">
            <span className="whitespace-nowrap text-[clamp(11px,1.2vw,13px)] font-bold uppercase tracking-wider text-[#0F2C59]">
              {title}
            </span>
            <span className="rounded-md bg-[#F3ECDF] px-2 py-0.5 text-[10px] font-bold text-[#0F2C59]">
              {units.length} un. · {defs.length} col.
            </span>
            {defs.length > 0 && (
              <span
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold ${
                  summary.isComplete
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                    : "bg-amber-50 text-amber-800 border border-amber-300"
                }`}
              >
                {summary.isComplete ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : (
                  <AlertCircle className="h-3 w-3" />
                )}
                {summary.totalFilled}/{summary.totalExpected}
                {summary.incompleteColumnCount > 0
                  ? ` (${summary.incompleteColumnCount} pendente)`
                  : ""}
              </span>
            )}
            {summary.totalSurcharge > 0 && (
              <span className="rounded-md bg-[#0F2C59] px-2 py-0.5 text-[10px] font-bold text-[#FAF8F5]">
                + {formatCurrency(summary.totalSurcharge)}
              </span>
            )}
          </div>
        </button>

        <div className="flex flex-wrap items-center gap-1.5">
          {hasProductSettings && (
            <button
              type="button"
              onClick={handleSeedFromProduct}
              className="inline-flex items-center gap-1 rounded-lg border border-[#D4AF37]/50 bg-[#F3ECDF] px-2 py-1 text-[10px] font-bold text-[#0F2C59] hover:bg-[#EDE1CB]"
            >
              <Sparkles className="h-3 w-3 text-[#A88334]" />
              Importar inclusas
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setExpanded(true);
              setShowAddForm((prev) => !prev);
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-[#0F2C59] px-2.5 py-1 text-[10px] font-bold text-[#FAF8F5] hover:bg-[#173B73]"
          >
            <Plus className="h-3 w-3 text-[#D4AF37]" />
            Personalização
          </button>
          {availableAddons.length > 0 && (
            <div className="flex items-center gap-1">
              <select
                value={addonToAddId}
                onChange={(e) => setAddonToAddId(e.target.value)}
                className="h-7 rounded-lg border border-[#D4AF37]/40 bg-white px-2 text-[10px] font-semibold text-[#1B2537]"
              >
                <option value="">+ Adicional...</option>
                {availableAddons.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({formatCurrency(a.price)} ·{" "}
                    {a.chargeMode === "per_item" ? "fixo" : "por un."})
                  </option>
                ))}
              </select>
              {addonToAddId && (
                <button
                  type="button"
                  onClick={handleAddCatalogAddon}
                  className="h-7 rounded-lg bg-[#A88334] px-2 text-[10px] font-bold text-white hover:bg-[#8E6D28]"
                >
                  Inserir
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Add personalization inline form */}
      {showAddForm && (
        <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-lg border border-[#D4AF37]/40 bg-white p-2.5 sm:grid-cols-6">
          <div className="col-span-2">
            <label className="text-[10px] font-bold uppercase text-[#0F2C59]">
              Nome da coluna
            </label>
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Ex.: Nome individual, Mascote, Logo"
              className="mt-0.5 w-full rounded-lg border border-gray-200 px-2 py-1 text-xs focus:border-[#0F2C59] focus:outline-none"
            />
          </div>
          <div>
            <label className="text-[10px] font-bold uppercase text-[#0F2C59]">Tipo</label>
            <select
              value={newFieldType}
              onChange={(e) => setNewFieldType(e.target.value as PersonalizationFieldType)}
              className="mt-0.5 w-full rounded-lg border border-gray-200 px-2 py-1 text-xs"
            >
              <option value="text">Texto / Nome</option>
              <option value="image">Imagem / Arte</option>
              <option value="notes">Observação</option>
              <option value="select">Seleção</option>
            </select>
          </div>
          <div>
            <label className="text-[10px] font-bold uppercase text-[#0F2C59]">Aplicação</label>
            <select
              value={newMode}
              onChange={(e) => setNewMode(e.target.value as PersonalizationApplicationMode)}
              className="mt-0.5 w-full rounded-lg border border-gray-200 px-2 py-1 text-xs"
            >
              <option value="individual">Individual</option>
              <option value="all_units">Todas as un.</option>
              <option value="selected_units">Selecionadas</option>
            </select>
          </div>
          <div>
            <label className="text-[10px] font-bold uppercase text-[#0F2C59]">Cobrança</label>
            <select
              value={newChargeMode}
              onChange={(e) => setNewChargeMode(e.target.value as PersonalizationChargeMode)}
              className="mt-0.5 w-full rounded-lg border border-gray-200 px-2 py-1 text-xs"
            >
              <option value="included">Inclusa (R$ 0)</option>
              <option value="per_unit">Por unidade</option>
              <option value="per_item">Fixo por item</option>
            </select>
          </div>
          <div className="flex items-end gap-1.5">
            {newChargeMode !== "included" && (
              <input
                type="text"
                value={newUnitPrice}
                onChange={(e) => setNewUnitPrice(e.target.value)}
                placeholder="R$"
                className="w-20 rounded-lg border border-gray-200 px-2 py-1 text-xs"
              />
            )}
            <button
              type="button"
              onClick={handleAddPersonalization}
              className="rounded-lg bg-[#0F2C59] px-2.5 py-1 text-xs font-bold text-[#FAF8F5] hover:bg-[#173B73]"
            >
              Adicionar
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="rounded-lg border border-gray-200 p-1 text-gray-500 hover:bg-gray-50"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Paste list inline modal */}
      {pasteTargetDefId && (
        <div className="mt-2.5 rounded-lg border border-[#0F2C59]/30 bg-white p-2.5">
          <div className="mb-1 flex items-center justify-between">
            <span className="text-[11px] font-bold text-[#0F2C59]">
              Colar lista para:{" "}
              {defs.find((d) => d.id === pasteTargetDefId)?.label || "Coluna"} (mantém nomes
              repetidos)
            </span>
            <button
              type="button"
              onClick={() => setPasteTargetDefId(null)}
              className="text-gray-400 hover:text-gray-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <textarea
            rows={4}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={"Ana Paula\nMaria Clara\nAna Paula\nJoão Pedro"}
            className="w-full rounded-lg border border-gray-200 p-2 text-xs focus:border-[#0F2C59] focus:outline-none"
          />
          <div className="mt-1.5 flex items-center justify-between">
            <span className="text-[10px] text-gray-500">
              {parsePastedPersonalizationNames(pasteText).length} item(ns) detectado(s)
            </span>
            <button
              type="button"
              onClick={handleApplyPasteList}
              className="rounded-lg bg-[#0F2C59] px-3 py-1 text-[11px] font-bold text-[#FAF8F5]"
            >
              Aplicar na coluna
            </button>
          </div>
        </div>
      )}

      {/* Matrix table */}
      {expanded && defs.length > 0 && (
        <div className="mt-2.5 space-y-2">
          {/* Batch selection controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#F3ECDF] px-2.5 py-1.5 text-[10px]">
            <div className="flex flex-wrap items-center gap-2 font-semibold text-[#0F2C59]">
              <span>
                Seleção: <strong>{validSelectedIds.length}</strong>/{units.length}
              </span>
              <button type="button" onClick={selectAllUnits} className="underline hover:text-[#A88334]">
                Todas
              </button>
              <button type="button" onClick={clearSelection} className="underline hover:text-[#A88334]">
                Limpar
              </button>
              <button type="button" onClick={invertSelection} className="underline hover:text-[#A88334]">
                Inverter
              </button>
            </div>
            {summary.incompleteLabels.length > 0 && (
              <div className="flex items-center gap-1 font-bold text-amber-800">
                <AlertCircle className="h-3 w-3" />
                Incompleto: {summary.incompleteLabels.join(", ")}
              </div>
            )}
          </div>

          <div className="overflow-x-auto rounded-lg border border-[#D4AF37]/30 bg-white">
            <table className="w-full min-w-[680px] border-collapse text-left text-[11px]">
              <thead className="bg-[#FAF8F5] text-[#0F2C59]">
                <tr>
                  <th className="sticky left-0 z-10 w-8 border-b border-r border-gray-200 bg-[#FAF8F5] px-1.5 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={units.length > 0 && validSelectedIds.length === units.length}
                      onChange={(e) => (e.target.checked ? selectAllUnits() : clearSelection())}
                      aria-label="Selecionar todas as unidades"
                    />
                  </th>
                  <th className="sticky left-8 z-10 min-w-[150px] border-b border-r border-gray-200 bg-[#FAF8F5] px-2 py-2 font-bold">
                    Unidade / Variação
                  </th>
                  {defs.map((def) => {
                    const col = summary.columns.find((c) => c.defId === def.id);
                    const isUploadingShared = uploadingKey === `${def.id}:shared`;
                    return (
                      <th
                        key={def.id}
                        className="min-w-[190px] border-b border-r border-gray-200 px-2 py-2 align-top font-normal"
                      >
                        <div className="flex items-start justify-between gap-1">
                          <div className="min-w-0">
                            <div className="truncate font-bold text-[#0F2C59]">{def.label}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[9px]">
                              <span
                                className={`rounded px-1.5 py-0.5 font-bold ${
                                  col?.isIncluded
                                    ? "bg-emerald-50 text-emerald-700"
                                    : "bg-[#F3ECDF] text-[#A88334]"
                                }`}
                              >
                                {col?.isIncluded
                                  ? "Inclusa"
                                  : `${getChargeModeLabel(def.chargeMode, false)}${
                                      col && col.lineTotal > 0
                                        ? ` · +${formatCurrency(col.lineTotal)}`
                                        : ""
                                    }`}
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.5 font-bold ${
                                  col?.isComplete
                                    ? "bg-emerald-50 text-emerald-700"
                                    : "bg-amber-100 text-amber-800"
                                }`}
                              >
                                {col ? `${col.filled}/${col.expected}` : "0/0"}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveDef(def)}
                            className="rounded p-0.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                            title="Remover coluna"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>

                        {/* Application mode switcher */}
                        <div className="mt-1.5 flex items-center gap-1">
                          <select
                            value={def.applicationMode}
                            onChange={(e) =>
                              handleModeChange(def, e.target.value as PersonalizationApplicationMode)
                            }
                            className="w-full rounded border border-gray-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#1B2537]"
                          >
                            <option value="all_units">Todas as unidades</option>
                            <option value="selected_units">Unidades selecionadas</option>
                            <option value="individual">Individual por unidade</option>
                          </select>
                          {def.kind === "personalization" && def.fieldType !== "image" && (
                            <button
                              type="button"
                              onClick={() => {
                                setPasteTargetDefId(def.id);
                                setPasteText("");
                              }}
                              className="rounded border border-[#D4AF37]/40 bg-white p-1 text-[#0F2C59] hover:bg-[#F3ECDF]"
                              title="Colar lista de nomes"
                            >
                              <ClipboardPaste className="h-3 w-3" />
                            </button>
                          )}
                        </div>

                        {/* Shared value editor when all_units or selected_units */}
                        {def.kind === "personalization" &&
                          (def.applicationMode === "all_units" ||
                            def.applicationMode === "selected_units") && (
                            <div className="mt-1.5">
                              {def.fieldType === "image" ? (
                                <div className="flex items-center gap-1.5">
                                  {(def.sharedFileUrl || def.sharedFileRef) && (
                                    <div className="admin-checkerboard-bg h-7 w-7 shrink-0 overflow-hidden rounded border border-gray-200">
                                      <img
                                        src={def.sharedFileUrl || def.sharedFileRef}
                                        alt={def.sharedFileName || def.label}
                                        className="h-full w-full object-contain"
                                      />
                                    </div>
                                  )}
                                  <button
                                    type="button"
                                    disabled={isUploadingShared}
                                    onClick={() => triggerImageUpload(def.id)}
                                    className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-[#0F2C59]/30 bg-white px-2 py-1 text-[10px] font-bold text-[#0F2C59] hover:bg-[#F3ECDF]"
                                  >
                                    {isUploadingShared ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <Upload className="h-3 w-3" />
                                    )}
                                    {def.sharedFileName ? "Trocar arquivo" : "Enviar arquivo"}
                                  </button>
                                </div>
                              ) : (
                                <input
                                  type="text"
                                  value={def.sharedTextValue || ""}
                                  onChange={(e) => handleSharedTextChange(def.id, e.target.value)}
                                  placeholder="Valor compartilhado"
                                  className="w-full rounded border border-gray-200 bg-white px-1.5 py-0.5 text-[10px]"
                                />
                              )}
                            </div>
                          )}

                        {/* Apply current group button */}
                        {validSelectedIds.length > 0 &&
                          (def.applicationMode === "selected_units" || def.kind === "addon") && (
                            <button
                              type="button"
                              onClick={() => handleApplySelectedGroupToDef(def)}
                              className="mt-1 w-full rounded bg-[#0F2C59]/10 px-1.5 py-0.5 text-[9px] font-bold text-[#0F2C59] hover:bg-[#0F2C59]/20"
                            >
                              Aplicar às {validSelectedIds.length} selecionadas
                            </button>
                          )}
                      </th>
                    );
                  })}
                  <th className="w-8 border-b border-gray-200 px-1 py-2" />
                </tr>
              </thead>
              <tbody>
                {units.map((unit) => {
                  const isSelected = validSelectedIds.includes(unit.id);
                  return (
                    <tr
                      key={unit.id}
                      className={`border-b border-gray-100 last:border-b-0 ${
                        isSelected ? "bg-[#F3ECDF]/60" : "hover:bg-[#FAF8F5]/80"
                      }`}
                    >
                      <td className="sticky left-0 z-10 border-r border-gray-100 bg-inherit px-1.5 py-1.5 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectUnit(unit.id)}
                          aria-label={`Selecionar unidade ${unit.unitIndex}`}
                        />
                      </td>
                      <td className="sticky left-8 z-10 border-r border-gray-100 bg-inherit px-2 py-1.5">
                        <div className="flex items-center gap-1.5">
                          <span className="inline-flex h-5 min-w-[24px] items-center justify-center rounded bg-[#0F2C59] px-1 text-[10px] font-bold text-[#D4AF37]">
                            #{unit.unitIndex}
                          </span>
                          <input
                            type="text"
                            value={unit.label || ""}
                            onChange={(e) =>
                              handleUpdateUnitMeta(unit.id, { label: e.target.value })
                            }
                            placeholder={`Unidade ${unit.unitIndex}`}
                            className="w-full min-w-[90px] rounded border border-transparent bg-transparent px-1 py-0.5 text-[11px] font-semibold text-[#1B2537] hover:border-gray-200 focus:border-[#0F2C59] focus:bg-white focus:outline-none"
                          />
                        </div>
                        {(unit.variationLabel || unit.color || unit.model) && (
                          <div className="mt-0.5 truncate pl-7 text-[9px] text-gray-500">
                            {[unit.variationLabel, unit.color, unit.model]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        )}
                      </td>

                      {defs.map((def) => {
                        const val = def.unitValues?.[unit.id];
                        const isAssigned =
                          def.applicationMode === "all_units"
                            ? true
                            : def.applicationMode === "selected_units"
                              ? Array.isArray(def.selectedUnitIds) &&
                                def.selectedUnitIds.includes(unit.id)
                              : isEntryValueFilled(val, def);

                        // Addon column
                        if (def.kind === "addon") {
                          return (
                            <td key={def.id} className="border-r border-gray-100 px-2 py-1.5 text-center">
                              {def.applicationMode === "all_units" ? (
                                <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                                  <Check className="h-3 w-3" /> Aplicado
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleToggleUnitInDef(def, unit.id)}
                                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold transition ${
                                    isAssigned
                                      ? "bg-[#0F2C59] text-[#FAF8F5]"
                                      : "border border-gray-200 bg-white text-gray-500 hover:border-[#0F2C59]/40"
                                  }`}
                                >
                                  {isAssigned ? <Check className="h-3 w-3 text-[#D4AF37]" /> : null}
                                  {isAssigned ? "Incluído" : "Não aplicado"}
                                </button>
                              )}
                            </td>
                          );
                        }

                        // Shared personalization (all_units or selected_units)
                        if (def.applicationMode !== "individual") {
                          return (
                            <td key={def.id} className="border-r border-gray-100 px-2 py-1.5">
                              <div className="flex items-center gap-1.5">
                                {def.applicationMode === "selected_units" && (
                                  <input
                                    type="checkbox"
                                    checked={isAssigned}
                                    onChange={() => handleToggleUnitInDef(def, unit.id)}
                                  />
                                )}
                                {isAssigned ? (
                                  def.fieldType === "image" ? (
                                    <span className="inline-flex items-center gap-1 text-[10px] text-[#0F2C59]">
                                      {def.sharedFileUrl || def.sharedFileRef ? (
                                        <span className="admin-checkerboard-bg inline-block h-5 w-5 overflow-hidden rounded border border-gray-200">
                                          <img
                                            src={def.sharedFileUrl || def.sharedFileRef}
                                            alt=""
                                            className="h-full w-full object-contain"
                                          />
                                        </span>
                                      ) : (
                                        <AlertCircle className="h-3 w-3 text-amber-600" />
                                      )}
                                      <span className="truncate max-w-[110px]">
                                        {def.sharedFileName || "Arquivo pendente"}
                                      </span>
                                    </span>
                                  ) : (
                                    <span className="truncate text-[10px] text-[#1B2537]">
                                      {def.sharedTextValue || (
                                        <span className="text-amber-700 font-semibold">
                                          Pendente
                                        </span>
                                      )}
                                    </span>
                                  )
                                ) : (
                                  <span className="text-[10px] text-gray-400">—</span>
                                )}
                              </div>
                            </td>
                          );
                        }

                        // Individual personalization (text/notes/select or image)
                        const isUploadingCell = uploadingKey === `${def.id}:${unit.id}`;
                        if (def.fieldType === "image") {
                          const hasImg = Boolean(val?.fileUrl || val?.fileRef);
                          return (
                            <td key={def.id} className="border-r border-gray-100 px-2 py-1.5">
                              <div className="flex items-center gap-1.5">
                                {hasImg ? (
                                  <div className="admin-checkerboard-bg h-7 w-7 shrink-0 overflow-hidden rounded border border-[#D4AF37]/40">
                                    <img
                                      src={val?.fileUrl || val?.fileRef}
                                      alt={val?.fileName || ""}
                                      className="h-full w-full object-contain"
                                    />
                                  </div>
                                ) : (
                                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-dashed border-amber-300 bg-amber-50 text-amber-600">
                                    <ImageIcon className="h-3.5 w-3.5" />
                                  </span>
                                )}
                                <button
                                  type="button"
                                  disabled={isUploadingCell}
                                  onClick={() => triggerImageUpload(def.id, unit.id)}
                                  className="inline-flex flex-1 items-center justify-center gap-1 truncate rounded border border-gray-200 bg-white px-1.5 py-1 text-[10px] font-semibold text-[#0F2C59] hover:border-[#0F2C59]"
                                >
                                  {isUploadingCell ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Upload className="h-3 w-3" />
                                  )}
                                  <span className="truncate max-w-[90px]">
                                    {val?.fileName || "Enviar"}
                                  </span>
                                </button>
                                {hasImg && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleUnitValueChange(def.id, unit.id, {
                                        fileRef: "",
                                        fileUrl: "",
                                        fileName: "",
                                        hasAlpha: false,
                                      })
                                    }
                                    className="text-gray-400 hover:text-red-500"
                                    title="Limpar imagem"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            </td>
                          );
                        }

                        if (def.fieldType === "select" && Array.isArray(def.options) && def.options.length > 0) {
                          return (
                            <td key={def.id} className="border-r border-gray-100 px-2 py-1.5">
                              <select
                                value={val?.text || ""}
                                onChange={(e) =>
                                  handleUnitValueChange(def.id, unit.id, { text: e.target.value })
                                }
                                className={`w-full rounded border px-1.5 py-0.5 text-[10px] ${
                                  val?.text
                                    ? "border-gray-200 bg-white"
                                    : "border-amber-300 bg-amber-50/60"
                                }`}
                              >
                                <option value="">Selecionar...</option>
                                {def.options.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            </td>
                          );
                        }

                        return (
                          <td key={def.id} className="border-r border-gray-100 px-2 py-1.5">
                            <input
                              type="text"
                              value={val?.text || ""}
                              onChange={(e) =>
                                handleUnitValueChange(def.id, unit.id, { text: e.target.value })
                              }
                              placeholder="Pendente..."
                              className={`w-full rounded border px-1.5 py-0.5 text-[10px] focus:border-[#0F2C59] focus:outline-none ${
                                val?.text
                                  ? "border-gray-200 bg-white"
                                  : "border-amber-300 bg-amber-50/60"
                              }`}
                            />
                          </td>
                        );
                      })}

                      <td className="px-1 py-1.5 text-center">
                        <button
                          type="button"
                          onClick={() => handleRemoveUnit(unit)}
                          className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"
                          title={`Remover unidade #${unit.unitIndex}`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
