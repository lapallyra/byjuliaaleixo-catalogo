import type {
  CartItem,
  Order,
  OrderUnitChecklistGender,
  OrderUnitChecklistHistoryEntry,
  OrderUnitChecklistItem,
  ServicePersonalizationGroup,
} from "@lapallyra/contracts";

export interface ChecklistStats {
  produced: number;
  total: number;
  percent: number;
  percentLabel: string;
}

export interface ChecklistColumns {
  feminino: OrderUnitChecklistItem[];
  masculino: OrderUnitChecklistItem[];
  unclassified: OrderUnitChecklistItem[];
}

export type ChecklistMutationAction = "complete" | "reopen" | "toggle" | "classify";

export interface ValidatedChecklistMutation {
  ok: true;
  unitId: string;
  action: ChecklistMutationAction;
  completed?: boolean;
  gender?: "feminino" | "masculino";
}

export interface ChecklistMutationError {
  ok: false;
  error: string;
  field: string;
}

export function normalizeChecklistGender(value: unknown): OrderUnitChecklistGender {
  const token = String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

  if (token === "feminino" || token === "female" || token === "f") {
    return "feminino";
  }
  if (token === "masculino" || token === "male" || token === "m") {
    return "masculino";
  }
  return "unclassified";
}

function sanitizeIdPart(raw: unknown, fallback = "x"): string {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .slice(0, 40);
  return cleaned || fallback;
}

function extractColorAndModel(
  selectedVariations?: Record<string, string>,
  fallbackLabel?: string,
  variationDetails?: Array<{ variationName?: string; groupName?: string; optionName?: string }>
): { color?: string; model?: string } {
  let color = "";
  let model = "";

  const assignEntry = (rawKey: string, rawVal: string) => {
    const key = String(rawKey || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toLowerCase();
    const val = String(rawVal || "").trim();
    if (!val) return;
    if (!color && (key.includes("cor") || key.includes("color") || key.includes("ton"))) {
      color = val;
    } else if (
      !model &&
      (key.includes("modelo") ||
        key.includes("model") ||
        key.includes("tamanho") ||
        key.includes("size") ||
        key.includes("variacao") ||
        key.includes("capacidade"))
    ) {
      model = val;
    }
  };

  if (selectedVariations && typeof selectedVariations === "object") {
    for (const [k, v] of Object.entries(selectedVariations)) {
      assignEntry(k, String(v ?? ""));
    }
  }

  if (Array.isArray(variationDetails)) {
    for (const d of variationDetails) {
      assignEntry(String(d?.variationName || d?.groupName || ""), String(d?.optionName || ""));
    }
  }

  const label = String(fallbackLabel || "").trim();
  if (!color && !model && label) {
    model = label;
  }

  return {
    ...(color ? { color: color.slice(0, 80) } : {}),
    ...(model ? { model: model.slice(0, 120) } : {}),
  };
}

function getItemBaseKey(item: Partial<CartItem> | Record<string, any>, itemIndex: number): string {
  const raw = item?.productId || item?.id || item?.code || `item`;
  return `${sanitizeIdPart(raw, "item")}_${itemIndex}`;
}

function getUnitSourceMetadata(
  item: Partial<CartItem> | Record<string, any>,
  itemIndex: number
): { productName: string; itemId?: string; defaultColor?: string; defaultModel?: string } {
  const productName = String(
    item?.customerSuppliedProductName || item?.product_name || (item as any)?.name || `Item ${itemIndex + 1}`
  )
    .trim()
    .slice(0, 120);
  const itemIdRaw = String(item?.productId || item?.id || "").trim().slice(0, 80);
  const { color, model } = extractColorAndModel(
    item?.selectedVariations,
    item?.selectedVariation,
    Array.isArray(item?.selectedVariationDetails) ? item.selectedVariationDetails : undefined
  );

  return {
    productName,
    ...(itemIdRaw ? { itemId: itemIdRaw } : {}),
    ...(color ? { defaultColor: color } : {}),
    ...(model ? { defaultModel: model } : {}),
  };
}

function mergeWithSavedState(
  base: OrderUnitChecklistItem,
  savedMap: Map<string, OrderUnitChecklistItem>
): OrderUnitChecklistItem {
  const saved = savedMap.get(base.id);
  if (!saved) return base;

  const savedGender = normalizeChecklistGender(saved.gender);
  const hasSavedGender = savedGender !== "unclassified";
  const completed = Boolean(saved.completed);

  return {
    ...base,
    name: base.name || saved.name,
    color: base.color || saved.color,
    model: base.model || saved.model,
    variationLabel: base.variationLabel || saved.variationLabel,
    productName: base.productName || saved.productName,
    gender: hasSavedGender ? savedGender : base.gender,
    genderConfirmed: hasSavedGender ? Boolean(saved.genderConfirmed ?? true) : base.genderConfirmed,
    completed,
    locked: completed,
    ...(saved.completedAt ? { completedAt: saved.completedAt } : {}),
    ...(saved.completedBy ? { completedBy: saved.completedBy } : {}),
    ...(saved.reopenedAt ? { reopenedAt: saved.reopenedAt } : {}),
    ...(saved.reopenedBy ? { reopenedBy: saved.reopenedBy } : {}),
  };
}

/**
 * Extracts all individual trackable personalization units from an order.
 * - Uses deterministic IDs scoped by item index, group id, allocation id, and entry index
 *   (NEVER raw name text), so repeated names stay completely independent.
 * - Merges saved states from `order.productionUnitChecklist` by `id`.
 * - Preserves links to product, color, model, variation, and group.
 */
export function extractOrderChecklistUnits(
  order: Partial<Order> | Record<string, any> | null | undefined
): OrderUnitChecklistItem[] {
  if (!order || typeof order !== "object") return [];

  const savedList: OrderUnitChecklistItem[] = Array.isArray(order.productionUnitChecklist)
    ? order.productionUnitChecklist.filter((entry: any) => entry && typeof entry.id === "string" && entry.id.trim())
    : [];

  const savedMap = new Map<string, OrderUnitChecklistItem>();
  for (const s of savedList) {
    savedMap.set(s.id.trim(), s);
  }

  const rawItems = Array.isArray(order.items) ? order.items : [];
  const extracted: OrderUnitChecklistItem[] = [];
  const seenIds = new Set<string>();

  const pushUnit = (unit: OrderUnitChecklistItem) => {
    if (seenIds.has(unit.id)) return;
    seenIds.add(unit.id);
    extracted.push(mergeWithSavedState(unit, savedMap));
  };

  rawItems.forEach((item: any, itemIndex: number) => {
    if (!item || typeof item !== "object") return;
    const itemKey = getItemBaseKey(item, itemIndex);
    const meta = getUnitSourceMetadata(item, itemIndex);
    const groups: ServicePersonalizationGroup[] = Array.isArray(item.servicePersonalizationGroups)
      ? item.servicePersonalizationGroups.filter((g: any) => g && typeof g === "object")
      : [];

    let itemHasUnits = false;

    if (groups.length > 0) {
      groups.forEach((group, groupIndex) => {
        const groupId = sanitizeIdPart(group.id, `grp${groupIndex + 1}`);
        const groupTitle = String(group.title || "").trim().slice(0, 120);
        const mode = group.mode === "individual" ? "individual" : "coletiva";
        const collectiveText = String(group.collectiveText || "").trim().slice(0, 160);
        const allocations = Array.isArray(group.allocations) ? group.allocations : [];

        allocations.forEach((alloc, allocIndex) => {
          if (!alloc || typeof alloc !== "object") return;
          const allocId = sanitizeIdPart(alloc.id, `alloc${allocIndex + 1}`);
          const allocVar = extractColorAndModel(alloc.selectedVariations, alloc.variationLabel);
          const color = allocVar.color || meta.defaultColor;
          const model = allocVar.model || meta.defaultModel;
          const variationLabel = String(alloc.variationLabel || "").trim().slice(0, 160) || undefined;
          const allocNames = Array.isArray(alloc.names)
            ? alloc.names.map((n) => String(n ?? "").trim()).filter((n) => n.length > 0)
            : [];

          if (allocNames.length > 0) {
            allocNames.forEach((name, nIdx) => {
              itemHasUnits = true;
              const id = `srv_${itemKey}_${groupId}_${allocId}_n${nIdx}`;
              pushUnit({
                id,
                name: name.slice(0, 160),
                gender: "unclassified",
                genderConfirmed: false,
                itemIndex,
                ...(meta.itemId ? { itemId: meta.itemId } : {}),
                productName: meta.productName,
                groupId: String(group.id || groupId),
                ...(groupTitle ? { groupTitle } : {}),
                allocationId: String(alloc.id || allocId),
                ...(color ? { color } : {}),
                ...(model ? { model } : {}),
                ...(variationLabel ? { variationLabel } : {}),
                quantity: 1,
                completed: false,
                locked: false,
              });
            });
          } else if (mode === "coletiva" && (collectiveText || groupTitle)) {
            const allocQty = Math.max(0, Math.floor(Number(alloc.quantity) || 0));
            const safeLabel = collectiveText || groupTitle;
            for (let uIdx = 0; uIdx < allocQty; uIdx += 1) {
              itemHasUnits = true;
              const id = `srv_${itemKey}_${groupId}_${allocId}_u${uIdx}`;
              pushUnit({
                id,
                name: safeLabel,
                gender: "unclassified",
                genderConfirmed: false,
                itemIndex,
                ...(meta.itemId ? { itemId: meta.itemId } : {}),
                productName: meta.productName,
                groupId: String(group.id || groupId),
                ...(groupTitle ? { groupTitle } : {}),
                allocationId: String(alloc.id || allocId),
                ...(color ? { color } : {}),
                ...(model ? { model } : {}),
                ...(variationLabel ? { variationLabel } : {}),
                quantity: 1,
                completed: false,
                locked: false,
              });
            }
          }
        });

        const groupNames = Array.isArray(group.names)
          ? group.names.map((n) => String(n ?? "").trim()).filter((n) => n.length > 0)
          : [];

        if (groupNames.length > 0) {
          groupNames.forEach((name, nIdx) => {
            itemHasUnits = true;
            const id = `srv_${itemKey}_${groupId}_gn${nIdx}`;
            pushUnit({
              id,
              name: name.slice(0, 160),
              gender: "unclassified",
              genderConfirmed: false,
              itemIndex,
              ...(meta.itemId ? { itemId: meta.itemId } : {}),
              productName: meta.productName,
              groupId: String(group.id || groupId),
              ...(groupTitle ? { groupTitle } : {}),
              ...(meta.defaultColor ? { color: meta.defaultColor } : {}),
              ...(meta.defaultModel ? { model: meta.defaultModel } : {}),
              quantity: 1,
              completed: false,
              locked: false,
            });
          });
        } else if (allocations.length === 0 && mode === "coletiva" && (collectiveText || groupTitle)) {
          const gQty = Math.max(0, Math.floor(Number(group.quantity) || 0));
          const safeLabel = collectiveText || groupTitle;
          for (let uIdx = 0; uIdx < gQty; uIdx += 1) {
            itemHasUnits = true;
            const id = `srv_${itemKey}_${groupId}_gu${uIdx}`;
            pushUnit({
              id,
              name: safeLabel,
              gender: "unclassified",
              genderConfirmed: false,
              itemIndex,
              ...(meta.itemId ? { itemId: meta.itemId } : {}),
              productName: meta.productName,
              groupId: String(group.id || groupId),
              ...(groupTitle ? { groupTitle } : {}),
              ...(meta.defaultColor ? { color: meta.defaultColor } : {}),
              ...(meta.defaultModel ? { model: meta.defaultModel } : {}),
              quantity: 1,
              completed: false,
              locked: false,
            });
          }
        }
      });
    }

    const multiUnits = Array.isArray(item.personalizationUnits)
      ? item.personalizationUnits.filter((u: any) => u && typeof u.id === "string" && u.id.trim())
      : [];
    const multiDefs = Array.isArray(item.multiPersonalizations)
      ? item.multiPersonalizations.filter((d: any) => d && typeof d === "object")
      : [];

    if (!itemHasUnits && multiUnits.length > 0 && multiDefs.length > 0) {
      const nameDef = multiDefs.find(
        (d: any) =>
          d.kind === "personalization" &&
          d.fieldType === "text" &&
          (d.applicationMode === "individual" || String(d.fieldKey || "").toLowerCase().includes("nome"))
      );
      multiUnits.forEach((unit: any, uIdx: number) => {
        itemHasUnits = true;
        const unitIdSafe = sanitizeIdPart(unit.id, `u${uIdx + 1}`);
        const id = `mp_${itemKey}_${unitIdSafe}`;
        const unitName = nameDef ? String(nameDef.unitValues?.[unit.id]?.text || "").trim() : "";
        const fallbackLabel = String(unit.label || `Unidade ${unit.unitIndex || uIdx + 1}`).trim();
        const color = String(unit.color || meta.defaultColor || "").trim() || undefined;
        const model = String(unit.model || meta.defaultModel || "").trim() || undefined;
        const variationLabel = String(unit.variationLabel || "").trim().slice(0, 160) || undefined;

        const appliedSummaryParts: string[] = [];
        for (const def of multiDefs) {
          if (def === nameDef) continue;
          const label = String(def.label || "").trim();
          if (!label) continue;
          if (def.applicationMode === "all_units") {
            appliedSummaryParts.push(label);
          } else if (def.applicationMode === "selected_units") {
            if (Array.isArray(def.selectedUnitIds) && def.selectedUnitIds.includes(unit.id)) {
              appliedSummaryParts.push(label);
            }
          } else if (def.applicationMode === "individual") {
            const v = def.unitValues?.[unit.id];
            if (
              v &&
              (def.kind === "addon"
                ? v.enabled === true
                : String(v.text || v.fileUrl || v.fileRef || "").trim().length > 0)
            ) {
              appliedSummaryParts.push(label);
            }
          }
        }

        pushUnit({
          id,
          name: (unitName || fallbackLabel).slice(0, 160),
          gender: "unclassified",
          genderConfirmed: false,
          itemIndex,
          ...(meta.itemId ? { itemId: meta.itemId } : {}),
          productName: meta.productName,
          ...(appliedSummaryParts.length > 0
            ? { groupTitle: appliedSummaryParts.join(" • ").slice(0, 120) }
            : {}),
          ...(color ? { color } : {}),
          ...(model ? { model } : {}),
          ...(variationLabel ? { variationLabel } : {}),
          quantity: 1,
          completed: false,
          locked: false,
        });
      });
    }

    const persList = Array.isArray(item.personalizationList)
      ? item.personalizationList.map((n: any) => String(n ?? "").trim()).filter((n: string) => n.length > 0)
      : [];

    if (!itemHasUnits && persList.length > 0) {
      persList.forEach((name: string, pIdx: number) => {
        const id = `item_${itemKey}_pl_${pIdx}`;
        pushUnit({
          id,
          name: name.slice(0, 160),
          gender: "unclassified",
          genderConfirmed: false,
          itemIndex,
          ...(meta.itemId ? { itemId: meta.itemId } : {}),
          productName: meta.productName,
          ...(meta.defaultColor ? { color: meta.defaultColor } : {}),
          ...(meta.defaultModel ? { model: meta.defaultModel } : {}),
          quantity: 1,
          completed: false,
          locked: false,
        });
      });
    }
  });

  // Preserve any previously saved entries not matched by current items so history is never silently dropped
  for (const saved of savedList) {
    const id = saved.id.trim();
    if (!seenIds.has(id)) {
      seenIds.add(id);
      const completed = Boolean(saved.completed);
      const gender = normalizeChecklistGender(saved.gender);
      extracted.push({
        ...saved,
        id,
        name: String(saved.name || "").trim() || "Unidade",
        gender,
        genderConfirmed: gender !== "unclassified" ? Boolean(saved.genderConfirmed ?? true) : false,
        quantity: Math.max(1, Math.floor(Number(saved.quantity) || 1)),
        completed,
        locked: completed,
      });
    }
  }

  return extracted;
}

const ptCollator = new Intl.Collator("pt-BR", {
  sensitivity: "base",
  numeric: true,
});

function compareUnitsAlpha(a: OrderUnitChecklistItem, b: OrderUnitChecklistItem): number {
  const byName = ptCollator.compare(a.name || "", b.name || "");
  if (byName !== 0) return byName;
  const byColor = ptCollator.compare(a.color || "", b.color || "");
  if (byColor !== 0) return byColor;
  return ptCollator.compare(a.id || "", b.id || "");
}

/**
 * Splits units into Feminino (left), Masculino (right), and unclassified fallback.
 * Each list is sorted independently A–Z in PT-BR.
 */
export function splitChecklistByGenderColumns(
  units: OrderUnitChecklistItem[]
): ChecklistColumns {
  const feminino: OrderUnitChecklistItem[] = [];
  const masculino: OrderUnitChecklistItem[] = [];
  const unclassified: OrderUnitChecklistItem[] = [];

  for (const unit of units) {
    const g = normalizeChecklistGender(unit.gender);
    if (g === "feminino") {
      feminino.push(unit);
    } else if (g === "masculino") {
      masculino.push(unit);
    } else {
      unclassified.push(unit);
    }
  }

  feminino.sort(compareUnitsAlpha);
  masculino.sort(compareUnitsAlpha);
  unclassified.sort(compareUnitsAlpha);

  return { feminino, masculino, unclassified };
}

/**
 * Formats checklist completion stats using PT-BR comma decimal (e.g., `47/167`, `28,1%`).
 */
export function formatChecklistPercentLabel(produced: number, total: number): string {
  if (total <= 0) return "0,0%";
  const clamped = Math.max(0, Math.min(produced, total));
  const pct = Math.round((clamped / total) * 1000) / 10;
  return `${pct.toFixed(1).replace(".", ",")}%`;
}

export function computeChecklistStats(units: OrderUnitChecklistItem[]): ChecklistStats {
  const total = units.length;
  const produced = units.reduce((sum, u) => sum + (u.completed ? 1 : 0), 0);
  const percent = total > 0 ? Math.round((produced / total) * 1000) / 10 : 0;
  return {
    produced,
    total,
    percent,
    percentLabel: formatChecklistPercentLabel(produced, total),
  };
}

/**
 * Validates incoming checklist mutation payloads on both frontend and backend.
 */
export function validateChecklistMutationInput(
  raw: unknown
): ValidatedChecklistMutation | ChecklistMutationError {
  if (!raw || typeof raw !== "object") {
    return { ok: false, field: "body", error: "Dados da atualização inválidos." };
  }

  const body = raw as Record<string, unknown>;
  const unitId = String(body.unitId ?? "").trim();
  if (!unitId || unitId.length > 200 || !/^[a-zA-Z0-9_-]+$/.test(unitId)) {
    return { ok: false, field: "unitId", error: "Identificador da unidade inválido." };
  }

  const rawAction = String(body.action ?? "").trim().toLowerCase();
  if (
    rawAction !== "complete" &&
    rawAction !== "reopen" &&
    rawAction !== "toggle" &&
    rawAction !== "classify"
  ) {
    return { ok: false, field: "action", error: "Ação de checklist inválida." };
  }

  const action: ChecklistMutationAction = rawAction;

  if (action === "classify") {
    const normalized = normalizeChecklistGender(body.gender);
    if (normalized !== "feminino" && normalized !== "masculino") {
      return {
        ok: false,
        field: "gender",
        error: "Selecione Feminino ou Masculino para classificar o nome.",
      };
    }
    return { ok: true, unitId, action, gender: normalized };
  }

  if (action === "toggle" && typeof body.completed !== "boolean") {
    return {
      ok: false,
      field: "completed",
      error: "Informe se a unidade foi concluída ou reaberta.",
    };
  }

  return {
    ok: true,
    unitId,
    action,
    ...(typeof body.completed === "boolean" ? { completed: body.completed } : {}),
  };
}

export function buildUnitProductionProgressSummaryFromChecklist(
  units: OrderUnitChecklistItem[],
  updatedAt: string,
  updatedBy: string
): Array<{
  itemId?: string;
  productName?: string;
  producedQty: number;
  totalQty: number;
  updatedAt?: string;
  updatedBy?: string;
}> {
  const byItem = new Map<
    string,
    { itemId?: string; productName?: string; producedQty: number; totalQty: number }
  >();

  for (const unit of units) {
    const key = `${unit.itemIndex ?? 0}::${unit.itemId || unit.productName || ""}`;
    const existing = byItem.get(key) || {
      ...(unit.itemId ? { itemId: unit.itemId } : {}),
      ...(unit.productName ? { productName: unit.productName } : {}),
      producedQty: 0,
      totalQty: 0,
    };
    existing.totalQty += 1;
    if (unit.completed) existing.producedQty += 1;
    byItem.set(key, existing);
  }

  return Array.from(byItem.values()).map((entry) => ({
    ...entry,
    updatedAt,
    updatedBy,
  }));
}

export function getChecklistHistoryList(
  order: Partial<Order> | Record<string, any> | null | undefined
): OrderUnitChecklistHistoryEntry[] {
  if (!order || !Array.isArray(order.productionChecklistHistory)) return [];
  return order.productionChecklistHistory.filter(
    (entry: any) => entry && typeof entry === "object" && entry.unitId
  );
}
