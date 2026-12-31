import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Layers,
  ListOrdered,
  Package,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type {
  ServiceGroupMode,
  ServicePersonalizationGroup,
  ServiceVariationAllocation,
  Variation,
} from "@lapallyra/contracts";
import {
  createServiceEntryId,
  getServiceGroupQuantity,
  getServiceVariationAllocationQuantity,
  normalizeServiceNamesList,
  parseBulkServiceNames,
  summarizeServiceGroupQuantities,
} from "@lapallyra/domain-rules";
import {
  formatVariationSelectionLabel,
  normalizeProductVariations,
} from "@lapallyra/domain-rules";
import { NumericInput } from "./ui/NumericInput";

interface ServicePersonalizationGroupsEditorProps {
  productName?: string;
  productVariations?: Variation[];
  contractedQuantity: number;
  onContractedQuantityChange?: (nextQty: number) => void;
  customerSuppliedProductName: string;
  customerSuppliedProductDescription: string;
  onCustomerSuppliedChange: (patch: {
    customerSuppliedProductName?: string;
    customerSuppliedProductDescription?: string;
  }) => void;
  groups: ServicePersonalizationGroup[];
  onGroupsChange: (nextGroups: ServicePersonalizationGroup[]) => void;
  variant?: "storefront" | "admin" | "review";
  readOnly?: boolean;
  lockQuantities?: boolean;
  showValidationFeedback?: boolean;
}

export const ServicePersonalizationGroupsEditor: React.FC<
  ServicePersonalizationGroupsEditorProps
> = ({
  productVariations,
  contractedQuantity,
  onContractedQuantityChange,
  customerSuppliedProductName,
  customerSuppliedProductDescription,
  onCustomerSuppliedChange,
  groups,
  onGroupsChange,
  variant = "storefront",
  readOnly = false,
  lockQuantities = false,
  showValidationFeedback = false,
}) => {
  const isAdmin = variant === "admin";
  const normalizedVariations = useMemo(
    () =>
      normalizeProductVariations(productVariations).map((g) => ({
        ...g,
        options: g.options.filter((o) => o.active !== false),
      })).filter((g) => g.options.length > 0),
    [productVariations]
  );

  // Per-group draft variation selection for adding an allocation row
  const [draftSelectionByGroup, setDraftSelectionByGroup] = useState<
    Record<string, Record<string, string>>
  >({});
  // Per-group / per-allocation bulk paste toggle and text
  const [bulkOpenKey, setBulkOpenKey] = useState<string | null>(null);
  const [bulkDraftText, setBulkDraftText] = useState<string>("");

  const divergence = useMemo(
    () => summarizeServiceGroupQuantities(groups, contractedQuantity),
    [groups, contractedQuantity]
  );

  const buildDefaultSelection = (): Record<string, string> => {
    const sel: Record<string, string> = {};
    for (const g of normalizedVariations) {
      if (g.options[0]?.name) {
        sel[g.name] = g.options[0].name;
      }
    }
    return sel;
  };

  const handleAddGroup = () => {
    if (readOnly || lockQuantities) return;
    const nextNum = String(groups.length + 1).padStart(2, "0");
    const newGroup: ServicePersonalizationGroup = {
      id: createServiceEntryId("grp"),
      title: `Grupo ${nextNum}`,
      mode: "coletiva",
      collectiveText: "",
      notes: "",
      quantity: 0,
      names: [],
      allocations: [],
    };
    onGroupsChange([...groups, newGroup]);
  };

  const handleRemoveGroup = (groupId: string) => {
    if (readOnly || lockQuantities) return;
    onGroupsChange(groups.filter((g) => g.id !== groupId));
  };

  const updateGroup = (
    groupId: string,
    updater: (g: ServicePersonalizationGroup) => ServicePersonalizationGroup
  ) => {
    onGroupsChange(groups.map((g) => (g.id === groupId ? updater(g) : g)));
  };

  const handleAddVariationAllocation = (
    groupId: string,
    explicitSelection?: Record<string, string>
  ) => {
    if (readOnly || lockQuantities) return;
    const targetGroup = groups.find((g) => g.id === groupId);
    if (!targetGroup) return;

    const chosenSel =
      explicitSelection ||
      draftSelectionByGroup[groupId] ||
      buildDefaultSelection();

    const label =
      Object.keys(chosenSel).length > 0
        ? formatVariationSelectionLabel(chosenSel)
        : "Sem variação específica";

    // Avoid adding duplicate identical variation within the same group; focus/increment if existing
    const existingIdx = targetGroup.allocations.findIndex((a) => {
      const aLbl =
        a.variationLabel ||
        (a.selectedVariations
          ? formatVariationSelectionLabel(a.selectedVariations)
          : "");
      return aLbl.toLowerCase() === label.toLowerCase();
    });

    if (existingIdx > -1) {
      updateGroup(groupId, (g) => {
        const nextAllocs = g.allocations.map((a, idx) =>
          idx === existingIdx
            ? { ...a, quantity: Math.max(1, getServiceVariationAllocationQuantity(a) + 1) }
            : a
        );
        return {
          ...g,
          allocations: nextAllocs,
          quantity: nextAllocs.reduce(
            (s, a) => s + getServiceVariationAllocationQuantity(a),
            0
          ),
        };
      });
      return;
    }

    const newAlloc: ServiceVariationAllocation = {
      id: createServiceEntryId("alloc"),
      ...(Object.keys(chosenSel).length > 0 ? { selectedVariations: chosenSel } : {}),
      variationLabel: label,
      quantity: 1,
      names: targetGroup.mode === "individual" ? [""] : undefined,
    };

    updateGroup(groupId, (g) => {
      const nextAllocs = [...g.allocations, newAlloc];
      return {
        ...g,
        allocations: nextAllocs,
        quantity: nextAllocs.reduce(
          (s, a) => s + getServiceVariationAllocationQuantity(a),
          0
        ),
      };
    });
  };

  const handleUpdateAllocationQty = (
    groupId: string,
    allocId: string,
    nextQty: number
  ) => {
    if (readOnly || lockQuantities) return;
    const safeQty = Math.max(0, Math.floor(Number.isFinite(nextQty) ? nextQty : 0));
    updateGroup(groupId, (g) => {
      const nextAllocs = g.allocations.map((a) =>
        a.id === allocId ? { ...a, quantity: safeQty } : a
      );
      return {
        ...g,
        allocations: nextAllocs,
        quantity: nextAllocs.reduce(
          (s, a) => s + getServiceVariationAllocationQuantity(a),
          0
        ),
      };
    });
  };

  const handleRemoveAllocation = (groupId: string, allocId: string) => {
    if (readOnly || lockQuantities) return;
    updateGroup(groupId, (g) => {
      const nextAllocs = g.allocations.filter((a) => a.id !== allocId);
      return {
        ...g,
        allocations: nextAllocs,
        quantity:
          nextAllocs.length > 0
            ? nextAllocs.reduce(
                (s, a) => s + getServiceVariationAllocationQuantity(a),
                0
              )
            : g.names?.length || 0,
      };
    });
  };

  const handleUpdateAllocationNames = (
    groupId: string,
    allocId: string,
    nextRawNames: string[],
    autoSyncQtyIfMatching = false
  ) => {
    if (readOnly) return;
    updateGroup(groupId, (g) => {
      const nextAllocs = g.allocations.map((a) => {
        if (a.id !== allocId) return a;
        const cleanCount = nextRawNames.filter((n) => n.trim().length > 0).length;
        const prevCleanCount = (a.names || []).filter((n) => n.trim().length > 0).length;
        const shouldSyncQty =
          !lockQuantities &&
          autoSyncQtyIfMatching &&
          (a.quantity === 0 || a.quantity === prevCleanCount);
        return {
          ...a,
          names: nextRawNames,
          quantity: shouldSyncQty ? cleanCount : a.quantity,
        };
      });
      return {
        ...g,
        allocations: nextAllocs,
        quantity: nextAllocs.reduce(
          (s, a) => s + getServiceVariationAllocationQuantity(a),
          0
        ),
      };
    });
  };

  const handleUpdateGroupNames = (
    groupId: string,
    nextRawNames: string[],
    autoSyncQtyIfMatching = false
  ) => {
    if (readOnly) return;
    updateGroup(groupId, (g) => {
      const cleanCount = nextRawNames.filter((n) => n.trim().length > 0).length;
      const prevCleanCount = (g.names || []).filter((n) => n.trim().length > 0).length;
      const shouldSyncQty =
        !lockQuantities &&
        autoSyncQtyIfMatching &&
        g.allocations.length === 0 &&
        (g.quantity === 0 || g.quantity === prevCleanCount);
      return {
        ...g,
        names: nextRawNames,
        quantity: shouldSyncQty ? cleanCount : g.quantity,
      };
    });
  };

  const containerCls = isAdmin
    ? "rounded-[12px] border border-slate-200/85 bg-white/85 backdrop-blur-sm p-3 space-y-3"
    : "rounded-xl border border-[#D4AF37]/35 bg-[#FCF9F3] p-3.5 sm:p-4 space-y-3.5";

  const labelCls = isAdmin
    ? "text-[12px] font-medium text-[#334155] block mb-1"
    : "text-[11px] font-bold uppercase tracking-wider text-[#0F2C59] block mb-1";

  const inputCls = isAdmin
    ? "w-full h-[38px] px-3 rounded-[10px] border border-slate-200 bg-white text-[13px] text-[#1E293B] outline-none focus:border-[#0F2C59]/50"
    : "w-full h-10 px-3 rounded-xl border border-[#DFD5C5] bg-white text-sm text-[#1B2537] outline-none focus:border-[#0F2C59]";

  const primaryBtnCls = isAdmin
    ? "h-[36px] px-3 rounded-[10px] bg-[#0F2C59] hover:bg-[#0B2246] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
    : "h-9 px-3 rounded-xl bg-[#0F2C59] hover:bg-[#163B74] text-[#FAF8F5] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer";

  const secondaryBtnCls = isAdmin
    ? "h-[34px] px-2.5 rounded-[9px] border border-slate-200 bg-white hover:bg-slate-50 text-[#0F2C59] text-[12px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
    : "h-8 px-2.5 rounded-lg border border-[#D4AF37]/40 bg-white hover:bg-[#FAF8F5] text-[#0F2C59] text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer";

  const [isCustomerSupplied, setIsCustomerSupplied] = useState<boolean>(() => {
    return Boolean(
      customerSuppliedProductName ||
      customerSuppliedProductDescription ||
      groups.length > 0
    );
  });

  return (
    <div className={containerCls}>
      {/* 1. Identificação do Fornecimento: Produto fornecido pelo cliente? [ Sim ] [ Não ] */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-[12px] border border-slate-200/80 bg-slate-50/60">
          <div className="flex items-center gap-2">
            <Package size={16} className="text-[#0F2C59]" />
            <span className="text-[13px] font-semibold text-[#1E293B]">
              Produto fornecido pelo cliente?
            </span>
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              disabled={readOnly}
              onClick={() => {
                setIsCustomerSupplied(true);
                if (!customerSuppliedProductName) {
                  onCustomerSuppliedChange({ customerSuppliedProductName: "Produto fornecido" });
                }
              }}
              className={`px-3 py-1 rounded-md text-[12px] font-semibold transition-colors cursor-pointer ${
                isCustomerSupplied
                  ? "bg-[#0F2C59] text-white shadow-xs"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              Sim
            </button>
            <button
              type="button"
              disabled={readOnly}
              onClick={() => {
                setIsCustomerSupplied(false);
                onCustomerSuppliedChange({
                  customerSuppliedProductName: "",
                  customerSuppliedProductDescription: "",
                });
              }}
              className={`px-3 py-1 rounded-md text-[12px] font-semibold transition-colors cursor-pointer ${
                !isCustomerSupplied
                  ? "bg-slate-200 text-[#0F2C59]"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              Não
            </button>
          </div>
        </div>

        {isCustomerSupplied && (
          <div className="space-y-3 pt-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>Produto fornecido</label>
                <input
                  type="text"
                  readOnly={readOnly}
                  value={customerSuppliedProductName}
                  onChange={(e) =>
                    onCustomerSuppliedChange({
                      customerSuppliedProductName: e.target.value,
                    })
                  }
                  placeholder="Ex: Copo térmico 473 ml, Abridor..."
                  className={`${inputCls} ${readOnly ? "bg-slate-50 text-slate-600" : ""}`}
                />
              </div>
              <div>
                <label className={labelCls}>Observações do fornecimento</label>
                <input
                  type="text"
                  readOnly={readOnly}
                  value={customerSuppliedProductDescription}
                  onChange={(e) =>
                    onCustomerSuppliedChange({
                      customerSuppliedProductDescription: e.target.value,
                    })
                  }
                  placeholder="Ex: Cliente entregará na recepção do ateliê..."
                  className={`${inputCls} ${readOnly ? "bg-slate-50 text-slate-600" : ""}`}
                />
              </div>
            </div>

            {/* Tabela Compacta e Editável: Produto | Modelo | Cor | Quantidade | Ações */}
            <div className="rounded-[12px] border border-slate-200/95 bg-white overflow-hidden shadow-xs">
              <div className="bg-[#0F2C59] px-3.5 py-2.5 flex items-center justify-between text-white">
                <div className="flex items-center gap-2">
                  <Layers size={15} className="text-[#D4AF37]" />
                  <span className="text-[13px] font-semibold">
                    Cadastro dos produtos e variações fornecidas ({groups.length})
                  </span>
                </div>
                {!readOnly && !lockQuantities && (
                  <button
                    type="button"
                    onClick={handleAddGroup}
                    className="h-[32px] px-3 rounded-[8px] bg-[#D4AF37] hover:bg-[#c29d2f] text-[#0F2C59] text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Plus size={14} strokeWidth={2.5} />
                    <span>Adicionar variação</span>
                  </button>
                )}
              </div>

              {groups.length === 0 ? (
                <div className="p-6 text-center text-slate-500 text-[13px]">
                  Nenhuma variação ou grupo cadastrado. Clique em <strong>+ Adicionar variação</strong> para incluir itens (ex: Copo térmico 473 ml — Preto — 60 un.).
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/75 text-[11px] font-bold uppercase tracking-wider text-[#0F2C59]">
                        <th className="py-2.5 px-3">Produto</th>
                        <th className="py-2.5 px-3">Modelo</th>
                        <th className="py-2.5 px-3">Cor</th>
                        <th className="py-2.5 px-3 w-28">Quantidade</th>
                        <th className="py-2.5 px-3 text-right w-20">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-[13px] text-[#1E293B]">
                      {groups.map((group, gIdx) => (
                        <tr key={group.id || gIdx} className="hover:bg-slate-50/60 transition-colors">
                          <td className="py-2 px-3">
                            <input
                              type="text"
                              readOnly={readOnly}
                              value={group.title}
                              onChange={(e) =>
                                updateGroup(group.id, (g) => ({
                                  ...g,
                                  title: e.target.value,
                                }))
                              }
                              placeholder="Ex: Copo térmico 473 ml"
                              className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-[13px] font-medium text-[#0F2C59] outline-none focus:border-[#0F2C59]/50"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="text"
                              readOnly={readOnly}
                              value={group.collectiveText || ""}
                              onChange={(e) =>
                                updateGroup(group.id, (g) => ({
                                  ...g,
                                  collectiveText: e.target.value,
                                }))
                              }
                              placeholder="Ex: 473 ml"
                              className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-700 outline-none focus:border-[#0F2C59]/50"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="text"
                              readOnly={readOnly}
                              value={group.notes || ""}
                              onChange={(e) =>
                                updateGroup(group.id, (g) => ({
                                  ...g,
                                  notes: e.target.value,
                                }))
                              }
                              placeholder="Ex: Preto / Verde militar"
                              className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-700 outline-none focus:border-[#0F2C59]/50"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <NumericInput
                              readOnly={readOnly || lockQuantities}
                              value={group.quantity || ""}
                              onChange={(e) => {
                                const val = Math.max(0, parseInt(e.target.value) || 0);
                                updateGroup(group.id, (g) => ({
                                  ...g,
                                  quantity: val,
                                }));
                              }}
                              placeholder="0"
                              className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-[13px] font-semibold text-[#0F2C59] tabular-nums outline-none focus:border-[#0F2C59]/50"
                            />
                          </td>
                          <td className="py-2 px-3 text-right">
                            {!readOnly && !lockQuantities && (
                              <button
                                type="button"
                                onClick={() => handleRemoveGroup(group.id)}
                                title="Remover variação"
                                className="h-8 w-8 rounded-lg border border-slate-200 bg-white text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Total & Divergence Indicator */}
              {groups.length > 0 && (
                <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    {divergence.status === "matched" ? (
                      <CheckCircle2 size={15} className="text-emerald-600" />
                    ) : (
                      <AlertTriangle size={15} className="text-amber-600" />
                    )}
                    <span className="font-semibold text-slate-700">
                      Total fornecido: <strong className="text-[#0F2C59]">{divergence.totalAllocated} unidades</strong>
                    </span>
                    {contractedQuantity > 0 && (
                      <span className="text-slate-500">
                        (Contratado: {contractedQuantity} un.)
                      </span>
                    )}
                  </div>
                  {divergence.hasDivergence && onContractedQuantityChange && !readOnly && !lockQuantities && (
                    <button
                      type="button"
                      onClick={() => onContractedQuantityChange(divergence.totalAllocated)}
                      className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-[11px] font-semibold text-[#0F2C59] hover:bg-amber-100/60 transition-colors cursor-pointer"
                    >
                      Ajustar total contratado para {divergence.totalAllocated} un.
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Grupos de Personalização */}
      <div
        className={`pt-2.5 border-t space-y-2.5 ${
          isAdmin ? "border-slate-200/75" : "border-[#D4AF37]/20"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers
              size={15}
              className={isAdmin ? "text-[#0F2C59]" : "text-[#A88334]"}
            />
            <span
              className={
                isAdmin
                  ? "text-[13px] font-semibold text-[#1E293B]"
                  : "text-xs font-bold uppercase tracking-wider text-[#0F2C59]"
              }
            >
              Grupos de personalização e variações ({groups.length})
            </span>
          </div>

          {!readOnly && !lockQuantities && (
            <button
              type="button"
              onClick={handleAddGroup}
              className={primaryBtnCls}
            >
              <Plus size={14} strokeWidth={2.2} />
              <span>Adicionar grupo</span>
            </button>
          )}
        </div>

        {/* Painel de conferência de quantidades & divergências — exibido somente durante o preenchimento de grupos ou validação para avançar */}
        {groups.length > 0 &&
          (divergence.hasDivergence ||
            divergence.status === "matched" ||
            (showValidationFeedback && divergence.totalAllocated === 0)) && (
            <div
              className={`rounded-xl border px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
                divergence.status === "matched"
                  ? "bg-emerald-50/80 border-emerald-200 text-emerald-800"
                  : "bg-amber-50/85 border-amber-300 text-amber-900"
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {divergence.status === "matched" ? (
                  <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle size={15} className="text-amber-600 shrink-0" />
                )}
                <span className="font-medium">
                  {divergence.totalAllocated === 0
                    ? `Informe a quantidade distribuída nos grupos criados (total contratado: ${divergence.contractedQuantity} unid.).`
                    : divergence.message}
                </span>
              </div>

              {!readOnly &&
                !lockQuantities &&
                onContractedQuantityChange &&
                divergence.totalAllocated > 0 &&
                divergence.hasDivergence && (
                  <button
                    type="button"
                    onClick={() =>
                      onContractedQuantityChange(divergence.totalAllocated)
                    }
                    className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-[11px] font-semibold text-[#0F2C59] hover:bg-amber-100/60 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Ajustar total p/ {divergence.totalAllocated} un.
                  </button>
                )}
            </div>
          )}

        {groups.length === 0 ? (
          <div
            className={`rounded-xl border border-dashed py-4 px-3 text-center text-xs ${
              isAdmin
                ? "border-slate-200 bg-slate-50/60 text-[#64748B]"
                : "border-[#D4AF37]/35 bg-white/70 text-[#1B2537]/70"
            }`}
          >
            Nenhum grupo criado ainda. Clique em{" "}
            <strong>+ Adicionar grupo</strong> para dividir por escrita/arte,
            variações (cores/modelos) e quantidades ou listas individuais de nomes.
          </div>
        ) : (
          <div className="space-y-3">
            {groups.map((group, gIdx) => {
              const groupQty = getServiceGroupQuantity(group);
              const draftSel =
                draftSelectionByGroup[group.id] || buildDefaultSelection();
              const isSingleVariationGroup = normalizedVariations.length === 1;
              const groupBulkKey = `grp-${group.id}`;
              const groupNames = Array.isArray(group.names) ? group.names : [];

              return (
                <div
                  key={group.id || gIdx}
                  className={`rounded-xl border p-3 space-y-3 ${
                    isAdmin
                      ? "border-slate-200/90 bg-slate-50/45"
                      : "border-[#D4AF37]/30 bg-white"
                  }`}
                >
                  {/* Cabeçalho do grupo */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-200/70">
                    <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                      <span className="px-2 py-0.5 rounded-md bg-[#0F2C59]/10 text-[#0F2C59] text-[11px] font-bold shrink-0">
                        #{gIdx + 1}
                      </span>
                      <input
                        type="text"
                        readOnly={readOnly}
                        value={group.title}
                        aria-label={`Título do grupo ${gIdx + 1}`}
                        onChange={(e) =>
                          updateGroup(group.id, (g) => ({
                            ...g,
                            title: e.target.value,
                          }))
                        }
                        placeholder="Ex: Escrita X, Turma A..."
                        className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-[13px] font-semibold text-[#0F2C59] outline-none focus:border-[#0F2C59]/50 flex-1 min-w-[160px]"
                      />
                      <span className="text-[11.5px] font-semibold text-[#0F2C59] tabular-nums px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#D4AF37]/35">
                        {groupQty} unid.
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {!readOnly && (
                        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                          {(
                            [
                              { id: "coletiva", label: "Escrita coletiva" },
                              { id: "individual", label: "Lista individual" },
                            ] as Array<{ id: ServiceGroupMode; label: string }>
                          ).map((m) => {
                            const active = group.mode === m.id;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() =>
                                  updateGroup(group.id, (g) => ({
                                    ...g,
                                    mode: m.id,
                                  }))
                                }
                                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                                  active
                                    ? "bg-[#0F2C59] text-white"
                                    : "text-slate-600 hover:bg-slate-50"
                                }`}
                              >
                                {m.label}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {!readOnly && !lockQuantities && (
                        <button
                          type="button"
                          onClick={() => handleRemoveGroup(group.id)}
                          aria-label={`Remover grupo ${group.title}`}
                          title="Remover grupo"
                          className="h-8 w-8 rounded-lg border border-slate-200 bg-white text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Texto coletivo / observação do grupo */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className={labelCls}>
                        {group.mode === "coletiva"
                          ? "Texto / arte coletiva deste grupo"
                          : "Tema / padrão da lista (opcional)"}
                      </label>
                      <input
                        type="text"
                        readOnly={readOnly}
                        value={group.collectiveText || ""}
                        onChange={(e) =>
                          updateGroup(group.id, (g) => ({
                            ...g,
                            collectiveText: e.target.value,
                          }))
                        }
                        placeholder={
                          group.mode === "coletiva"
                            ? "Ex: Gravação 'Gratidão 2026'..."
                            : "Ex: Fonte Vivás dourada..."
                        }
                        className={`${inputCls} ${readOnly ? "bg-slate-50" : ""}`}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Observações do grupo (opcional)</label>
                      <input
                        type="text"
                        readOnly={readOnly}
                        value={group.notes || ""}
                        onChange={(e) =>
                          updateGroup(group.id, (g) => ({
                            ...g,
                            notes: e.target.value,
                          }))
                        }
                        placeholder="Ex: Embalar separado, lado esquerdo..."
                        className={`${inputCls} ${readOnly ? "bg-slate-50" : ""}`}
                      />
                    </div>
                  </div>

                  {/* Distribuição por variações do serviço */}
                  {normalizedVariations.length > 0 ? (
                    <div className="space-y-2 pt-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11.5px] font-semibold text-[#0F2C59]">
                          Variações e quantidades neste grupo
                        </span>
                      </div>

                      {/* Atalhos rápidos quando há apenas 1 grupo de variação (ex: Cor) */}
                      {!readOnly && !lockQuantities && isSingleVariationGroup && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-[#64748B] mr-1">
                            Incluir {normalizedVariations[0].name}:
                          </span>
                          {normalizedVariations[0].options.map((opt) => {
                            const sel = { [normalizedVariations[0].name]: opt.name };
                            const selLbl = formatVariationSelectionLabel(sel).toLowerCase();
                            const alreadyAdded = group.allocations.some(
                              (a) =>
                                (
                                  a.variationLabel ||
                                  (a.selectedVariations
                                    ? formatVariationSelectionLabel(a.selectedVariations)
                                    : "")
                                ).toLowerCase() === selLbl
                            );
                            return (
                              <button
                                key={opt.id || opt.name}
                                type="button"
                                onClick={() =>
                                  handleAddVariationAllocation(group.id, sel)
                                }
                                className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                  alreadyAdded
                                    ? "border-[#0F2C59] bg-[#0F2C59]/10 text-[#0F2C59]"
                                    : "border-slate-200 bg-white text-[#1E293B] hover:border-[#0F2C59]/50"
                                }`}
                              >
                                <Plus size={11} />
                                <span>{opt.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Seletores para múltiplos grupos de variação */}
                      {!readOnly && !lockQuantities && !isSingleVariationGroup && (
                        <div className="flex flex-wrap items-end gap-2 p-2 rounded-lg bg-slate-50/80 border border-slate-200/80">
                          {normalizedVariations.map((v) => (
                            <div key={v.id} className="min-w-[130px] flex-1">
                              <label className="text-[10.5px] font-medium text-[#64748B] block mb-0.5">
                                {v.name}
                              </label>
                              <select
                                value={draftSel[v.name] || v.options[0]?.name || ""}
                                onChange={(e) =>
                                  setDraftSelectionByGroup((prev) => ({
                                    ...prev,
                                    [group.id]: {
                                      ...(prev[group.id] || buildDefaultSelection()),
                                      [v.name]: e.target.value,
                                    },
                                  }))
                                }
                                className="w-full h-9 px-2 rounded-lg border border-slate-200 bg-white text-xs text-[#1E293B]"
                              >
                                {v.options.map((opt) => (
                                  <option key={opt.id || opt.name} value={opt.name}>
                                    {opt.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          ))}
                          <button
                            type="button"
                            onClick={() => handleAddVariationAllocation(group.id)}
                            className={secondaryBtnCls}
                          >
                            <Plus size={13} />
                            <span>Variação</span>
                          </button>
                        </div>
                      )}

                      {/* Linhas de variação adicionadas no grupo */}
                      {group.allocations.length > 0 ? (
                        <div className="space-y-2">
                          {group.allocations.map((alloc) => {
                            const allocLabel =
                              alloc.variationLabel ||
                              (alloc.selectedVariations
                                ? formatVariationSelectionLabel(alloc.selectedVariations)
                                : "Variação");
                            const allocNames = Array.isArray(alloc.names)
                              ? alloc.names
                              : [];
                            const allocBulkKey = `alloc-${group.id}-${alloc.id}`;
                            const showNamesEditor =
                              group.mode === "individual" || allocNames.length > 0;

                            return (
                              <div
                                key={alloc.id}
                                className="rounded-lg border border-slate-200/90 bg-[#FAF8F5]/75 p-2.5 space-y-2"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-[#0F2C59]">
                                    {allocLabel}
                                  </span>

                                  <div className="flex items-center gap-2">
                                    <label className="text-[11px] text-[#64748B]">
                                      Qtd:
                                    </label>
                                    <NumericInput
                                      min={0}
                                      step={1}
                                      readOnly={readOnly || lockQuantities}
                                      value={alloc.quantity}
                                      aria-label={`Quantidade de ${allocLabel}`}
                                      onChange={(e) =>
                                        handleUpdateAllocationQty(
                                          group.id,
                                          alloc.id,
                                          Number(e.target.value)
                                        )
                                      }
                                      className={`w-20 h-8 px-2 rounded-lg border border-slate-200 bg-white text-center text-xs font-bold text-[#0F2C59] tabular-nums ${
                                        readOnly || lockQuantities
                                          ? "bg-slate-50 text-slate-600"
                                          : ""
                                      }`}
                                    />

                                    {!readOnly && !showNamesEditor && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleUpdateAllocationNames(
                                            group.id,
                                            alloc.id,
                                            [""]
                                          )
                                        }
                                        className="h-8 px-2 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-[#0F2C59] hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
                                        title="Adicionar lista numerada de nomes para esta variação"
                                      >
                                        <ListOrdered size={12} />
                                        <span>Nomes</span>
                                      </button>
                                    )}

                                    {!readOnly && !lockQuantities && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleRemoveAllocation(group.id, alloc.id)
                                        }
                                        aria-label={`Remover variação ${allocLabel}`}
                                        className="h-8 w-8 rounded-lg border border-slate-200 bg-white text-slate-400 hover:text-rose-600 hover:border-rose-200 inline-flex items-center justify-center cursor-pointer"
                                      >
                                        <X size={13} />
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {showNamesEditor && (
                                  <div className="pl-2 border-l-2 border-[#D4AF37]/40 space-y-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-[11px] font-medium text-[#475569]">
                                        Lista numerada ({allocNames.filter((n) => n.trim()).length}
                                        {alloc.quantity > 0 ? ` / ${alloc.quantity}` : ""} nome(s))
                                      </span>
                                      {!readOnly && (
                                        <div className="flex items-center gap-1.5">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              if (bulkOpenKey === allocBulkKey) {
                                                setBulkOpenKey(null);
                                                setBulkDraftText("");
                                              } else {
                                                setBulkOpenKey(allocBulkKey);
                                                setBulkDraftText("");
                                              }
                                            }}
                                            className={secondaryBtnCls}
                                          >
                                            <ClipboardPaste size={12} />
                                            <span>Colar lista</span>
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleUpdateAllocationNames(
                                                group.id,
                                                alloc.id,
                                                [...allocNames, ""]
                                              )
                                            }
                                            className={secondaryBtnCls}
                                          >
                                            <Plus size={12} />
                                            <span>Nome</span>
                                          </button>
                                        </div>
                                      )}
                                    </div>

                                    {bulkOpenKey === allocBulkKey && !readOnly && (
                                      <div className="p-2.5 rounded-lg bg-white border border-[#D4AF37]/40 space-y-2">
                                        <p className="text-[11px] text-[#475569]">
                                          Cole um nome por linha. Eles serão adicionados na lista numerada abaixo.
                                        </p>
                                        <textarea
                                          rows={4}
                                          value={bulkDraftText}
                                          onChange={(e) => setBulkDraftText(e.target.value)}
                                          placeholder={"Ana Paula\nBruno Silva\nCarla Souza"}
                                          className="w-full p-2 rounded-lg border border-slate-200 text-xs outline-none focus:border-[#0F2C59]"
                                        />
                                        <div className="flex justify-end gap-2">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setBulkOpenKey(null);
                                              setBulkDraftText("");
                                            }}
                                            className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs text-slate-600 cursor-pointer"
                                          >
                                            Cancelar
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const parsed = parseBulkServiceNames(bulkDraftText);
                                              if (parsed.length > 0) {
                                                const currentClean = allocNames.filter((n) =>
                                                  n.trim()
                                                );
                                                handleUpdateAllocationNames(
                                                  group.id,
                                                  alloc.id,
                                                  [...currentClean, ...parsed],
                                                  true
                                                );
                                              }
                                              setBulkOpenKey(null);
                                              setBulkDraftText("");
                                            }}
                                            className={primaryBtnCls}
                                          >
                                            Aplicar lista
                                          </button>
                                        </div>
                                      </div>
                                    )}

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                      {allocNames.map((entry, nIdx) => (
                                        <div
                                          key={nIdx}
                                          className="flex items-center gap-1.5"
                                        >
                                          <span className="w-6 text-right text-[11px] font-bold text-[#A88334] tabular-nums shrink-0">
                                            {nIdx + 1}.
                                          </span>
                                          <input
                                            type="text"
                                            readOnly={readOnly}
                                            value={entry}
                                            onChange={(e) => {
                                              const next = [...allocNames];
                                              next[nIdx] = e.target.value;
                                              handleUpdateAllocationNames(
                                                group.id,
                                                alloc.id,
                                                next,
                                                true
                                              );
                                            }}
                                            placeholder={`Nome ${nIdx + 1}`}
                                            className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-[#1E293B] outline-none focus:border-[#0F2C59]"
                                          />
                                          {!readOnly && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleUpdateAllocationNames(
                                                  group.id,
                                                  alloc.id,
                                                  allocNames.filter((_, i) => i !== nIdx),
                                                  true
                                                )
                                              }
                                              aria-label={`Remover nome ${nIdx + 1}`}
                                              className="h-7 w-7 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center shrink-0 cursor-pointer"
                                            >
                                              <X size={12} />
                                            </button>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-[11px] text-[#64748B]">
                          Selecione acima as variações pertencentes a este grupo e informe suas quantidades.
                        </p>
                      )}
                    </div>
                  ) : (
                    /* Serviço sem variações cadastradas: quantidade direta do grupo e/ou lista numerada */
                    <div className="space-y-2.5 pt-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <label className="text-xs font-medium text-[#334155]">
                            Quantidade deste grupo:
                          </label>
                          <NumericInput
                            min={0}
                            step={1}
                            readOnly={readOnly || lockQuantities}
                            value={group.quantity}
                            onChange={(e) => {
                              const q = Math.max(0, Math.floor(Number(e.target.value) || 0));
                              updateGroup(group.id, (g) => ({ ...g, quantity: q }));
                            }}
                            className="w-24 h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-center text-xs font-bold text-[#0F2C59] tabular-nums"
                          />
                        </div>

                        {!readOnly && (group.mode === "individual" || groupNames.length > 0) && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                if (bulkOpenKey === groupBulkKey) {
                                  setBulkOpenKey(null);
                                  setBulkDraftText("");
                                } else {
                                  setBulkOpenKey(groupBulkKey);
                                  setBulkDraftText("");
                                }
                              }}
                              className={secondaryBtnCls}
                            >
                              <ClipboardPaste size={12} />
                              <span>Colar lista</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateGroupNames(group.id, [...groupNames, ""])
                              }
                              className={secondaryBtnCls}
                            >
                              <Plus size={12} />
                              <span>Nome</span>
                            </button>
                          </div>
                        )}
                      </div>

                      {(group.mode === "individual" || groupNames.length > 0) && (
                        <div className="space-y-2 pl-2 border-l-2 border-[#D4AF37]/40">
                          {bulkOpenKey === groupBulkKey && !readOnly && (
                            <div className="p-2.5 rounded-lg bg-slate-50 border border-[#D4AF37]/40 space-y-2">
                              <textarea
                                rows={4}
                                value={bulkDraftText}
                                onChange={(e) => setBulkDraftText(e.target.value)}
                                placeholder={"Ana Paula\nBruno Silva\nCarla Souza"}
                                className="w-full p-2 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-[#0F2C59]"
                              />
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBulkOpenKey(null);
                                    setBulkDraftText("");
                                  }}
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 cursor-pointer"
                                >
                                  Cancelar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const parsed = parseBulkServiceNames(bulkDraftText);
                                    if (parsed.length > 0) {
                                      const currentClean = normalizeServiceNamesList(groupNames);
                                      handleUpdateGroupNames(
                                        group.id,
                                        [...currentClean, ...parsed],
                                        true
                                      );
                                    }
                                    setBulkOpenKey(null);
                                    setBulkDraftText("");
                                  }}
                                  className={primaryBtnCls}
                                >
                                  Aplicar lista
                                </button>
                              </div>
                            </div>
                          )}

                          {groupNames.length === 0 ? (
                            <p className="text-[11px] text-[#64748B]">
                              Clique em <strong>+ Nome</strong> ou{" "}
                              <strong>Colar lista</strong> para informar os nomes individuais deste grupo.
                            </p>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {groupNames.map((entry, nIdx) => (
                                <div key={nIdx} className="flex items-center gap-1.5">
                                  <span className="w-6 text-right text-[11px] font-bold text-[#A88334] tabular-nums shrink-0">
                                    {nIdx + 1}.
                                  </span>
                                  <input
                                    type="text"
                                    readOnly={readOnly}
                                    value={entry}
                                    onChange={(e) => {
                                      const next = [...groupNames];
                                      next[nIdx] = e.target.value;
                                      handleUpdateGroupNames(group.id, next, true);
                                    }}
                                    placeholder={`Nome ${nIdx + 1}`}
                                    className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-[#1E293B] outline-none focus:border-[#0F2C59]"
                                  />
                                  {!readOnly && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleUpdateGroupNames(
                                          group.id,
                                          groupNames.filter((_, i) => i !== nIdx),
                                          true
                                        )
                                      }
                                      aria-label={`Remover nome ${nIdx + 1}`}
                                      className="h-7 w-7 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center shrink-0 cursor-pointer"
                                    >
                                      <X size={12} />
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
