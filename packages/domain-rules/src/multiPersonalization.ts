import type {
  CartItem,
  CheckoutAddon,
  OrderItemPersonalizationDef,
  OrderItemPersonalizationEntryValue,
  OrderItemUnitEntry,
  PersonalizationApplicationMode,
  PersonalizationChargeMode,
  Product,
  SelectedOrderAddon,
} from "@lapallyra/contracts";
import { asArray, asNumber, asString } from "./safeData.js";
import {
  normalizeAddonChargeMode,
  normalizeAddonSourceType,
  roundCurrency,
} from "./addons.js";

export interface PersonalizationColumnCompletion {
  defId: string;
  label: string;
  kind: "personalization" | "addon";
  applicationMode: PersonalizationApplicationMode;
  chargeMode: PersonalizationChargeMode;
  filled: number;
  expected: number;
  appliedUnitCount: number;
  chargeQuantity: number;
  unitPrice: number;
  lineTotal: number;
  isComplete: boolean;
  isIncluded: boolean;
  missingUnitIds: string[];
}

export interface MultiPersonalizationSummary {
  unitCount: number;
  columns: PersonalizationColumnCompletion[];
  totalFilled: number;
  totalExpected: number;
  incompleteColumnCount: number;
  incompleteLabels: string[];
  isComplete: boolean;
  totalSurcharge: number;
}

export interface RelationalOrderItemUnitPayload {
  clientId: string;
  unitIndex: number;
  unitCode: string | null;
  label: string;
  gender: "feminino" | "masculino" | "unclassified";
  genderConfirmed: boolean;
  variationLabel: string | null;
  selectedVariationsSnapshot: Record<string, string> | null;
  notes: string | null;
}

export interface RelationalOrderItemPersonalizationPayload {
  applicationScope: "individual" | "collective" | "selected_units";
  groupTitle: string | null;
  fieldKey: string;
  fieldType: "text" | "image" | "select" | "date" | "notes";
  label: string;
  textValue: string | null;
  fileUrlSnapshot: string | null;
  notes: string | null;
  displayOrder: number;
  unitLinks: Array<{
    unitClientId: string;
    customValueOverride: string | null;
  }>;
}

function makeShortToken(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createOrderItemUnitId(unitIndex: number): string {
  return `u${unitIndex}_${makeShortToken()}`;
}

export function createMultiPersonalizationId(prefix = "mp"): string {
  return `${prefix}_${makeShortToken()}`;
}

export function normalizePersonalizationApplicationMode(
  raw: unknown
): PersonalizationApplicationMode {
  if (raw === "individual" || raw === "selected_units" || raw === "all_units") {
    return raw;
  }
  if (raw === "collective") return "all_units";
  return "all_units";
}

export function toDbPersonalizationScope(
  mode: PersonalizationApplicationMode
): "individual" | "collective" | "selected_units" {
  if (mode === "individual") return "individual";
  if (mode === "selected_units") return "selected_units";
  return "collective";
}

export function getApplicationModeLabel(mode: PersonalizationApplicationMode): string {
  if (mode === "individual") return "Individual por unidade";
  if (mode === "selected_units") return "Unidades selecionadas";
  return "Todas as unidades";
}

export function getChargeModeLabel(
  chargeMode: PersonalizationChargeMode,
  isIncludedInProduct = false
): string {
  if (isIncludedInProduct || chargeMode === "included") return "Inclusa no produto";
  if (chargeMode === "per_item") return "Fixo por item";
  return "Por unidade";
}

function extractColorModelFromItem(
  item?: Partial<CartItem> | null
): { color?: string; model?: string; variationLabel?: string; selectedVariations?: Record<string, string> } {
  const selectedVariations =
    item?.selectedVariations && typeof item.selectedVariations === "object"
      ? { ...item.selectedVariations }
      : undefined;
  const variationLabel = asString(item?.selectedVariation).trim() || undefined;
  let color = "";
  let model = "";

  const assign = (keyRaw: string, valRaw: string) => {
    const key = keyRaw
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toLowerCase();
    const val = valRaw.trim();
    if (!val) return;
    if (!color && (key.includes("cor") || key.includes("color") || key.includes("ton"))) {
      color = val;
    } else if (
      !model &&
      (key.includes("modelo") ||
        key.includes("model") ||
        key.includes("tamanho") ||
        key.includes("capacidade"))
    ) {
      model = val;
    }
  };

  if (selectedVariations) {
    for (const [k, v] of Object.entries(selectedVariations)) {
      assign(k, String(v ?? ""));
    }
  }
  if (Array.isArray(item?.selectedVariationDetails)) {
    for (const d of item.selectedVariationDetails) {
      assign(String(d?.variationName || ""), String(d?.optionName || ""));
    }
  }

  return {
    ...(color ? { color } : {}),
    ...(model ? { model } : {}),
    ...(variationLabel ? { variationLabel } : {}),
    ...(selectedVariations ? { selectedVariations } : {}),
  };
}

/**
 * Ensures an order item has exactly `targetQuantity` unique unit entries.
 * Existing unit IDs, values, variations, colors, and models are always preserved.
 */
export function ensureOrderItemUnits(
  existingUnits: OrderItemUnitEntry[] | undefined | null,
  targetQuantity: number,
  itemMeta?: Partial<CartItem> | null
): OrderItemUnitEntry[] {
  const safeQty = Math.max(1, Math.floor(asNumber(targetQuantity, 1)));
  const current = Array.isArray(existingUnits)
    ? existingUnits.filter((u) => u && typeof u.id === "string" && u.id.trim().length > 0)
    : [];
  const defaults = extractColorModelFromItem(itemMeta);
  const usedIds = new Set<string>();
  const result: OrderItemUnitEntry[] = [];

  for (let i = 0; i < safeQty; i += 1) {
    const unitIndex = i + 1;
    const prev = current[i];
    if (prev) {
      let id = prev.id.trim();
      if (usedIds.has(id)) {
        id = createOrderItemUnitId(unitIndex);
      }
      usedIds.add(id);
      result.push({
        ...prev,
        id,
        unitIndex,
        unitCode: prev.unitCode || `UN-${String(unitIndex).padStart(2, "0")}`,
        label: prev.label || `Unidade ${unitIndex}`,
        variationLabel: prev.variationLabel ?? defaults.variationLabel,
        selectedVariations: prev.selectedVariations ?? defaults.selectedVariations,
        color: prev.color ?? defaults.color,
        model: prev.model ?? defaults.model,
      });
    } else {
      let id = createOrderItemUnitId(unitIndex);
      while (usedIds.has(id)) {
        id = createOrderItemUnitId(unitIndex);
      }
      usedIds.add(id);
      result.push({
        id,
        unitIndex,
        unitCode: `UN-${String(unitIndex).padStart(2, "0")}`,
        label: `Unidade ${unitIndex}`,
        ...(defaults.variationLabel ? { variationLabel: defaults.variationLabel } : {}),
        ...(defaults.selectedVariations ? { selectedVariations: defaults.selectedVariations } : {}),
        ...(defaults.color ? { color: defaults.color } : {}),
        ...(defaults.model ? { model: defaults.model } : {}),
      });
    }
  }

  return result;
}

export function isEntryValueFilled(
  value: OrderItemPersonalizationEntryValue | undefined | null,
  def: Pick<OrderItemPersonalizationDef, "kind" | "fieldType">
): boolean {
  if (!value) return false;
  if (def.kind === "addon") {
    return value.enabled === true;
  }
  if (def.fieldType === "image") {
    return Boolean(
      asString(value.fileUrl).trim() ||
        asString(value.fileRef).trim() ||
        asString(value.text).trim()
    );
  }
  return Boolean(asString(value.text).trim() || asString(value.notes).trim());
}

/**
 * Checks whether a specific unit has any filled individual personalization value
 * or explicit selected_units assignment (used to trigger confirmation before deleting).
 */
export function unitHasFilledPersonalizations(
  unitId: string,
  defs: OrderItemPersonalizationDef[] | undefined | null
): boolean {
  if (!unitId || !Array.isArray(defs) || defs.length === 0) return false;
  for (const def of defs) {
    if (def.applicationMode === "individual") {
      const val = def.unitValues?.[unitId];
      if (isEntryValueFilled(val, def)) return true;
    } else if (def.applicationMode === "selected_units") {
      if (Array.isArray(def.selectedUnitIds) && def.selectedUnitIds.includes(unitId)) {
        if (def.kind === "addon") return true;
        if (
          asString(def.sharedTextValue).trim() ||
          asString(def.sharedFileUrl).trim() ||
          asString(def.sharedFileRef).trim()
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

export function personalizationDefHasData(
  def: OrderItemPersonalizationDef | null | undefined
): boolean {
  if (!def) return false;
  if (asString(def.sharedTextValue).trim()) return true;
  if (asString(def.sharedFileUrl).trim() || asString(def.sharedFileRef).trim()) return true;
  if (Array.isArray(def.selectedUnitIds) && def.selectedUnitIds.length > 0) return true;
  if (def.unitValues && typeof def.unitValues === "object") {
    for (const val of Object.values(def.unitValues)) {
      if (isEntryValueFilled(val, def)) return true;
    }
  }
  return false;
}

/**
 * Parses a pasted list of names/values preserving order AND repeated names.
 * Supports newline, semicolon, tab, or comma separation.
 */
export function parsePastedPersonalizationNames(rawText: string): string[] {
  const safe = String(rawText ?? "");
  if (!safe.trim()) return [];
  const hasLineOrSemiOrTab = /[\r\n;\t]/.test(safe);
  const parts = hasLineOrSemiOrTab
    ? safe.split(/[\r\n;\t]+/)
    : safe.split(/,+/);
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}

/**
 * Applies a parsed list of names to units sequentially (preserving duplicate names independently).
 */
export function applyNamesListToUnits(
  units: OrderItemUnitEntry[],
  def: OrderItemPersonalizationDef,
  names: string[],
  startIndex = 0
): OrderItemPersonalizationDef {
  const nextUnitValues: Record<string, OrderItemPersonalizationEntryValue> = {
    ...(def.unitValues || {}),
  };
  const safeStart = Math.max(0, Math.floor(startIndex));
  for (let i = 0; i < names.length; i += 1) {
    const unit = units[safeStart + i];
    if (!unit) break;
    nextUnitValues[unit.id] = {
      ...(nextUnitValues[unit.id] || {}),
      text: names[i],
    };
  }
  return {
    ...def,
    applicationMode: "individual",
    unitValues: nextUnitValues,
  };
}

/**
 * Applies a shared value/file/enabled toggle in batch to selected units (or all units when omitted).
 */
export function applySharedValueToUnits(
  def: OrderItemPersonalizationDef,
  payload: Partial<OrderItemPersonalizationEntryValue>,
  targetUnitIds?: string[]
): OrderItemPersonalizationDef {
  if (!targetUnitIds || targetUnitIds.length === 0) {
    return {
      ...def,
      ...(payload.text !== undefined ? { sharedTextValue: payload.text } : {}),
      ...(payload.fileUrl !== undefined ? { sharedFileUrl: payload.fileUrl } : {}),
      ...(payload.fileRef !== undefined ? { sharedFileRef: payload.fileRef } : {}),
      ...(payload.fileName !== undefined ? { sharedFileName: payload.fileName } : {}),
      ...(payload.hasAlpha !== undefined ? { sharedHasAlpha: payload.hasAlpha } : {}),
    };
  }

  const nextUnitValues: Record<string, OrderItemPersonalizationEntryValue> = {
    ...(def.unitValues || {}),
  };
  const nextSelected = new Set(Array.isArray(def.selectedUnitIds) ? def.selectedUnitIds : []);

  for (const unitId of targetUnitIds) {
    if (!unitId) continue;
    nextUnitValues[unitId] = {
      ...(nextUnitValues[unitId] || {}),
      ...payload,
    };
    if (def.applicationMode === "selected_units") {
      if (payload.enabled === false) nextSelected.delete(unitId);
      else nextSelected.add(unitId);
    }
  }

  return {
    ...def,
    unitValues: nextUnitValues,
    ...(def.applicationMode === "selected_units"
      ? { selectedUnitIds: Array.from(nextSelected) }
      : {}),
  };
}

/**
 * Returns the exact list of unit IDs covered by a personalization/addon definition.
 */
export function computePersonalizationAppliedUnitIds(
  def: OrderItemPersonalizationDef,
  units: OrderItemUnitEntry[]
): string[] {
  const validIds = new Set(units.map((u) => u.id));
  if (def.applicationMode === "all_units") {
    return units.map((u) => u.id);
  }
  if (def.applicationMode === "selected_units") {
    return Array.from(new Set(asArray<string>(def.selectedUnitIds).filter((id) => validIds.has(id))));
  }
  // individual mode
  const applied: string[] = [];
  for (const u of units) {
    const val = def.unitValues?.[u.id];
    if (isEntryValueFilled(val, def)) {
      applied.push(u.id);
    }
  }
  return applied;
}

/**
 * Calculates billing using the personalization/addon's registered rule:
 * - included / isIncludedInProduct => R$ 0,00
 * - per_unit => unitPrice * appliedUnitCount
 * - per_item => unitPrice once if appliedUnitCount > 0 (0 if none applied)
 */
export function computePersonalizationDefBilling(
  def: OrderItemPersonalizationDef,
  units: OrderItemUnitEntry[]
): {
  appliedUnitIds: string[];
  appliedUnitCount: number;
  chargeQuantity: number;
  unitPrice: number;
  lineTotal: number;
  isIncluded: boolean;
} {
  const appliedUnitIds = computePersonalizationAppliedUnitIds(def, units);
  const appliedUnitCount = appliedUnitIds.length;
  const isIncluded = def.isIncludedInProduct || def.chargeMode === "included";
  const unitPrice = isIncluded ? 0 : Math.max(0, roundCurrency(asNumber(def.unitPrice, 0)));

  if (isIncluded || unitPrice === 0 || appliedUnitCount === 0) {
    return {
      appliedUnitIds,
      appliedUnitCount,
      chargeQuantity: 0,
      unitPrice,
      lineTotal: 0,
      isIncluded,
    };
  }

  const chargeQuantity = def.chargeMode === "per_item" ? 1 : appliedUnitCount;
  const lineTotal = roundCurrency(unitPrice * chargeQuantity);

  return {
    appliedUnitIds,
    appliedUnitCount,
    chargeQuantity,
    unitPrice,
    lineTotal,
    isIncluded,
  };
}

export function computeMultiPersonalizationSummary(
  defs: OrderItemPersonalizationDef[] | undefined | null,
  units: OrderItemUnitEntry[] | undefined | null
): MultiPersonalizationSummary {
  const safeUnits = Array.isArray(units) ? units : [];
  const safeDefs = Array.isArray(defs) ? defs : [];
  const columns: PersonalizationColumnCompletion[] = [];
  let totalFilled = 0;
  let totalExpected = 0;
  let totalSurcharge = 0;
  const incompleteLabels: string[] = [];

  for (const def of safeDefs) {
    const billing = computePersonalizationDefBilling(def, safeUnits);
    let filled = 0;
    let expected = 0;
    const missingUnitIds: string[] = [];

    const hasShared =
      def.kind === "addon"
        ? true
        : def.fieldType === "image"
          ? Boolean(asString(def.sharedFileUrl).trim() || asString(def.sharedFileRef).trim())
          : Boolean(asString(def.sharedTextValue).trim());

    if (def.applicationMode === "all_units") {
      expected = safeUnits.length;
      if (hasShared) {
        filled = safeUnits.length;
      } else {
        for (const u of safeUnits) {
          if (isEntryValueFilled(def.unitValues?.[u.id], def)) filled += 1;
          else missingUnitIds.push(u.id);
        }
      }
    } else if (def.applicationMode === "selected_units") {
      const selected = billing.appliedUnitIds;
      if (def.kind === "addon") {
        expected = selected.length;
        filled = selected.length;
      } else {
        expected = selected.length;
        if (hasShared) {
          filled = selected.length;
        } else {
          for (const uId of selected) {
            if (isEntryValueFilled(def.unitValues?.[uId], def)) filled += 1;
            else missingUnitIds.push(uId);
          }
        }
      }
    } else {
      // individual mode
      expected = safeUnits.length;
      if (def.kind === "addon") {
        // Optional addon toggles individually: complete if at least 0? Count filled vs total units cleanly
        filled = billing.appliedUnitCount;
      } else {
        for (const u of safeUnits) {
          if (isEntryValueFilled(def.unitValues?.[u.id], def)) filled += 1;
          else missingUnitIds.push(u.id);
        }
      }
    }

    const isComplete =
      def.kind === "addon"
        ? def.applicationMode === "selected_units"
          ? billing.appliedUnitCount > 0
          : true
        : expected === 0 || missingUnitIds.length === 0;

    if (!isComplete) {
      incompleteLabels.push(def.label || "Personalização");
    }

    totalFilled += filled;
    totalExpected += expected;
    totalSurcharge = roundCurrency(totalSurcharge + billing.lineTotal);

    columns.push({
      defId: def.id,
      label: def.label || "Personalização",
      kind: def.kind,
      applicationMode: def.applicationMode,
      chargeMode: def.chargeMode,
      filled,
      expected,
      appliedUnitCount: billing.appliedUnitCount,
      chargeQuantity: billing.chargeQuantity,
      unitPrice: billing.unitPrice,
      lineTotal: billing.lineTotal,
      isComplete,
      isIncluded: billing.isIncluded,
      missingUnitIds,
    });
  }

  return {
    unitCount: safeUnits.length,
    columns,
    totalFilled,
    totalExpected,
    incompleteColumnCount: incompleteLabels.length,
    incompleteLabels,
    isComplete: incompleteLabels.length === 0,
    totalSurcharge,
  };
}

/**
 * Synchronizes `item.selectedAddons` from `multiPersonalizations` so existing pricing,
 * stock deduction (`orderMaterials.ts`), documents, and order views all stay unified.
 * Addons NOT managed by `multiPersonalizations` are preserved intact.
 */
export function syncSelectedAddonsFromMultiPersonalizations(
  existingAddons: SelectedOrderAddon[] | any[] | undefined | null,
  defs: OrderItemPersonalizationDef[] | undefined | null,
  units: OrderItemUnitEntry[] | undefined | null,
  itemQuantity: number
): SelectedOrderAddon[] {
  const safeDefs = Array.isArray(defs) ? defs : [];
  const safeUnits = ensureOrderItemUnits(units, itemQuantity);
  const managedAddonIds = new Set<string>();

  for (const def of safeDefs) {
    managedAddonIds.add(def.sourceAddonId || `mp_${def.id}`);
  }

  const preserved: SelectedOrderAddon[] = [];
  for (const raw of asArray<any>(existingAddons)) {
    if (!raw || typeof raw !== "object" || typeof raw.addonId !== "string") continue;
    if (raw.addonId.startsWith("mp_")) continue;
    if (managedAddonIds.has(raw.addonId)) continue;
    preserved.push(raw as SelectedOrderAddon);
  }

  const synced: SelectedOrderAddon[] = [];
  for (const def of safeDefs) {
    const billing = computePersonalizationDefBilling(def, safeUnits);
    if (def.kind !== "addon" && billing.isIncluded) continue;
    if (billing.appliedUnitCount === 0) continue;

    const addonId = def.sourceAddonId || `mp_${def.id}`;
    const chargeMode = normalizeAddonChargeMode(
      def.chargeMode === "per_item" ? "per_item" : "per_unit"
    );
    const sourceType = normalizeAddonSourceType({
      sourceType: def.sourceType,
      sourceInsumoId: def.sourceInsumoId,
    });

    synced.push({
      addonId,
      name: def.label || "Adicional",
      unitPrice: billing.unitPrice,
      quantity: 1,
      chargeMode,
      sourceType,
      ...(sourceType === "stock" && def.sourceInsumoId ? { sourceInsumoId: def.sourceInsumoId } : {}),
      ...(def.sourceCode ? { sourceCode: def.sourceCode } : {}),
      ...(def.unit ? { unit: def.unit } : {}),
      totalPrice: billing.lineTotal,
      applicationMode: def.applicationMode,
      appliedUnitIds: billing.appliedUnitIds,
      appliedUnitCount: billing.appliedUnitCount,
    });
  }

  return [...preserved, ...synced];
}

/**
 * Seeds included personalizations from a product's `personalizationSettings` without duplicating.
 */
export function seedMultiPersonalizationsFromProduct(
  product: Partial<Product> | null | undefined,
  existingDefs: OrderItemPersonalizationDef[] | undefined | null
): OrderItemPersonalizationDef[] {
  const result = Array.isArray(existingDefs) ? [...existingDefs] : [];
  const existingKeys = new Set(result.map((d) => `${d.kind}:${d.fieldKey.toLowerCase()}`));
  const settings = asArray<NonNullable<Product["personalizationSettings"]>[number]>(
    product?.personalizationSettings
  );

  for (let i = 0; i < settings.length; i += 1) {
    const setting = settings[i];
    if (!setting?.label) continue;
    const key = asString(setting.id || setting.label).trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_");
    if (existingKeys.has(`personalization:${key}`)) continue;
    existingKeys.add(`personalization:${key}`);
    result.push({
      id: createMultiPersonalizationId("pers"),
      kind: "personalization",
      fieldKey: key || `campo_${i + 1}`,
      label: setting.label.trim(),
      fieldType: setting.type === "image" ? "image" : setting.type === "select" ? "select" : "text",
      applicationMode: "individual",
      isIncludedInProduct: true,
      chargeMode: "included",
      unitPrice: 0,
      required: Boolean(setting.isRequired),
      ...(Array.isArray(setting.options) && setting.options.length > 0
        ? { options: [...setting.options] }
        : {}),
      displayOrder: result.length,
    });
  }

  return result;
}

export function createDefFromCatalogAddon(
  addon: CheckoutAddon,
  applicationMode: PersonalizationApplicationMode = "all_units",
  unitIds: string[] = []
): OrderItemPersonalizationDef {
  return {
    id: createMultiPersonalizationId("add"),
    kind: "addon",
    fieldKey: `addon_${asString(addon.id).trim().replace(/[^a-zA-Z0-9_-]+/g, "_")}`,
    label: asString(addon.name, "Adicional").trim(),
    fieldType: "notes",
    applicationMode,
    isIncludedInProduct: false,
    chargeMode: normalizeAddonChargeMode(addon.chargeMode),
    unitPrice: Math.max(0, roundCurrency(asNumber(addon.price, 0))),
    sourceAddonId: addon.id,
    sourceType: normalizeAddonSourceType(addon),
    ...(addon.sourceInsumoId ? { sourceInsumoId: addon.sourceInsumoId } : {}),
    ...(addon.sourceCode ? { sourceCode: addon.sourceCode } : {}),
    ...(addon.unit ? { unit: addon.unit } : {}),
    selectedUnitIds: applicationMode === "selected_units" ? [...unitIds] : [],
    unitValues: {},
  };
}

/**
 * Returns the resolved text/file display value for a given unit & personalization def.
 */
export function resolveUnitPersonalizationValue(
  def: OrderItemPersonalizationDef,
  unitId: string
): { applied: boolean; text: string; fileUrl: string; fileRef: string; fileName: string; hasAlpha: boolean } {
  const override = def.unitValues?.[unitId];
  const isApplied =
    def.applicationMode === "all_units"
      ? true
      : def.applicationMode === "selected_units"
        ? Array.isArray(def.selectedUnitIds) && def.selectedUnitIds.includes(unitId)
        : isEntryValueFilled(override, def);

  if (!isApplied) {
    return { applied: false, text: "", fileUrl: "", fileRef: "", fileName: "", hasAlpha: false };
  }

  const text =
    def.applicationMode === "individual"
      ? asString(override?.text).trim()
      : asString(override?.text).trim() || asString(def.sharedTextValue).trim();
  const fileUrl =
    def.applicationMode === "individual"
      ? asString(override?.fileUrl).trim()
      : asString(override?.fileUrl).trim() || asString(def.sharedFileUrl).trim();
  const fileRef =
    def.applicationMode === "individual"
      ? asString(override?.fileRef).trim()
      : asString(override?.fileRef).trim() || asString(def.sharedFileRef).trim();
  const fileName =
    def.applicationMode === "individual"
      ? asString(override?.fileName).trim()
      : asString(override?.fileName).trim() || asString(def.sharedFileName).trim();
  const hasAlpha = Boolean(
    def.applicationMode === "individual" ? override?.hasAlpha : override?.hasAlpha ?? def.sharedHasAlpha
  );

  return { applied: true, text, fileUrl, fileRef, fileName, hasAlpha };
}

/**
 * Converts a CartItem (with `multiPersonalizations` + `personalizationUnits`, OR legacy fields)
 * into relational `order_item_units` + `order_item_personalizations` + `order_personalization_unit_links`.
 */
export function buildRelationalOrderItemPayload(
  item: Partial<CartItem> | any,
  lineIndex: number,
  orderCode: string
): {
  units: RelationalOrderItemUnitPayload[];
  personalizations: RelationalOrderItemPersonalizationPayload[];
} {
  const safeQty = Math.max(1, Math.floor(asNumber(item?.quantity, 1)));
  const multiDefs = Array.isArray(item?.multiPersonalizations)
    ? (item.multiPersonalizations as OrderItemPersonalizationDef[]).filter((d) => d && typeof d === "object")
    : [];

  if (multiDefs.length > 0 || (Array.isArray(item?.personalizationUnits) && item.personalizationUnits.length > 0)) {
    const unitEntries = ensureOrderItemUnits(item?.personalizationUnits, safeQty, item);
    const nameDef = multiDefs.find(
      (d) =>
        d.kind === "personalization" &&
        d.fieldType === "text" &&
        (d.applicationMode === "individual" || d.fieldKey.toLowerCase().includes("nome"))
    );

    const units: RelationalOrderItemUnitPayload[] = unitEntries.map((u) => {
      const individualName = nameDef ? asString(nameDef.unitValues?.[u.id]?.text).trim() : "";
      const fallbackLabel = asString(u.label).trim() || `Unidade ${u.unitIndex}`;
      return {
        clientId: u.id,
        unitIndex: u.unitIndex,
        unitCode: u.unitCode || `${orderCode}-${lineIndex + 1}-${u.unitIndex}`,
        label: individualName || fallbackLabel,
        gender: "unclassified",
        genderConfirmed: false,
        variationLabel: u.variationLabel || asString(item?.selectedVariation).trim() || null,
        selectedVariationsSnapshot:
          u.selectedVariations && typeof u.selectedVariations === "object"
            ? { ...u.selectedVariations }
            : null,
        notes: u.notes ? String(u.notes) : null,
      };
    });

    const personalizations: RelationalOrderItemPersonalizationPayload[] = multiDefs.map((def, idx) => {
      const scope = toDbPersonalizationScope(def.applicationMode);
      const appliedIds = computePersonalizationAppliedUnitIds(def, unitEntries);
      const unitLinks: Array<{ unitClientId: string; customValueOverride: string | null }> = [];

      for (const unitId of appliedIds) {
        const val = def.unitValues?.[unitId];
        let overrideText: string | null = null;
        if (def.kind === "addon") {
          overrideText = val?.notes ? String(val.notes) : null;
        } else if (def.fieldType === "image") {
          const ref = asString(val?.fileRef || val?.fileUrl).trim();
          overrideText = ref || (asString(val?.text).trim() || null);
        } else {
          overrideText = asString(val?.text || val?.notes).trim() || null;
        }
        unitLinks.push({
          unitClientId: unitId,
          customValueOverride: overrideText,
        });
      }

      const sharedFile = asString(def.sharedFileRef || def.sharedFileUrl).trim() || null;
      return {
        applicationScope: scope,
        groupTitle: def.groupTitle ? String(def.groupTitle) : def.kind === "addon" ? "Adicionais" : null,
        fieldKey: asString(def.fieldKey || def.id, `campo_${idx + 1}`),
        fieldType:
          def.fieldType === "image"
            ? "image"
            : def.fieldType === "select"
              ? "select"
              : def.fieldType === "notes"
                ? "notes"
                : "text",
        label: asString(def.label, `Personalização ${idx + 1}`),
        textValue:
          def.kind === "addon"
            ? `${def.applicationMode}:${appliedIds.length}/${unitEntries.length}`
            : asString(def.sharedTextValue).trim() || null,
        fileUrlSnapshot: sharedFile,
        notes: JSON.stringify({
          kind: def.kind,
          isIncludedInProduct: def.isIncludedInProduct,
          chargeMode: def.chargeMode,
          unitPrice: def.unitPrice,
          ...(def.sourceAddonId ? { sourceAddonId: def.sourceAddonId } : {}),
          ...(def.sourceType ? { sourceType: def.sourceType } : {}),
          ...(def.sourceInsumoId ? { sourceInsumoId: def.sourceInsumoId } : {}),
        }),
        displayOrder: def.displayOrder ?? idx,
        unitLinks,
      };
    });

    return { units, personalizations };
  }

  // Legacy fallback: personalizationList / personalizationValues
  const legacyList = Array.isArray(item?.personalizationList)
    ? item.personalizationList.map((n: any) => String(n ?? "").trim()).filter(Boolean)
    : [];
  const units: RelationalOrderItemUnitPayload[] = [];
  const personalizations: RelationalOrderItemPersonalizationPayload[] = [];

  if (legacyList.length > 0) {
    legacyList.forEach((name: string, idx: number) => {
      units.push({
        clientId: `legacy_${lineIndex}_${idx + 1}`,
        unitIndex: idx + 1,
        unitCode: `${orderCode}-${lineIndex + 1}-${idx + 1}`,
        label: name,
        gender: "unclassified",
        genderConfirmed: false,
        variationLabel: asString(item?.selectedVariation).trim() || null,
        selectedVariationsSnapshot:
          item?.selectedVariations && typeof item.selectedVariations === "object"
            ? { ...item.selectedVariations }
            : null,
        notes: null,
      });
    });
    personalizations.push({
      applicationScope: "individual",
      groupTitle: "Lista de nomes",
      fieldKey: "personalization_list",
      fieldType: "text",
      label: "Nome individual",
      textValue: null,
      fileUrlSnapshot: null,
      notes: null,
      displayOrder: 0,
      unitLinks: units.map((u) => ({
        unitClientId: u.clientId,
        customValueOverride: u.label,
      })),
    });
  }

  return { units, personalizations };
}

/**
 * Formats readable summary lines for documents (A4 Quote, 58mm Thermal, Production Sheet).
 */
export function formatMultiPersonalizationLines(item: Partial<CartItem> | any): string[] {
  const defs = Array.isArray(item?.multiPersonalizations)
    ? (item.multiPersonalizations as OrderItemPersonalizationDef[]).filter((d) => d && typeof d === "object")
    : [];
  if (defs.length === 0) return [];

  const safeQty = Math.max(1, Math.floor(asNumber(item?.quantity, 1)));
  const units = ensureOrderItemUnits(item?.personalizationUnits, safeQty, item);
  const lines: string[] = [];

  for (const def of defs) {
    const billing = computePersonalizationDefBilling(def, units);
    const modeLabel =
      def.applicationMode === "all_units"
        ? `todas (${units.length}/${units.length})`
        : def.applicationMode === "selected_units"
          ? `${billing.appliedUnitCount}/${units.length} un.`
          : `${billing.appliedUnitCount}/${units.length} ind.`;

    const costTag = billing.isIncluded
      ? " [Inclusa]"
      : def.chargeMode === "per_item"
        ? " [Fixo]"
        : "";

    if (def.kind === "addon") {
      const nums = billing.appliedUnitIds
        .map((id) => units.find((u) => u.id === id)?.unitIndex)
        .filter((n): n is number => typeof n === "number");
      const subsetInfo =
        def.applicationMode === "selected_units" && nums.length > 0 && nums.length < units.length
          ? ` — un.: ${nums.join(", ")}`
          : "";
      lines.push(`Adicional ${def.label} (${modeLabel}${costTag})${subsetInfo}`);
      continue;
    }

    if (def.applicationMode === "all_units" || def.applicationMode === "selected_units") {
      const valSummary =
        def.fieldType === "image"
          ? def.sharedFileName || (def.sharedFileUrl || def.sharedFileRef ? "arquivo anexado" : "pendente")
          : asString(def.sharedTextValue).trim() || "pendente";
      lines.push(`${def.label} (${modeLabel}${costTag}): ${valSummary}`);
    } else {
      const sampleValues = units
        .map((u) => {
          const val = def.unitValues?.[u.id];
          if (!isEntryValueFilled(val, def)) return null;
          if (def.fieldType === "image") {
            return `#${u.unitIndex}: ${val?.fileName || "arquivo"}`;
          }
          return `#${u.unitIndex}: ${asString(val?.text).trim()}`;
        })
        .filter((x): x is string => Boolean(x));
      if (sampleValues.length > 0) {
        const preview =
          sampleValues.length <= 6
            ? sampleValues.join(" | ")
            : `${sampleValues.slice(0, 6).join(" | ")} (+${sampleValues.length - 6})`;
        lines.push(`${def.label} (${modeLabel}${costTag}): ${preview}`);
      } else {
        lines.push(`${def.label} (${modeLabel}${costTag}): pendente`);
      }
    }
  }

  return lines;
}
