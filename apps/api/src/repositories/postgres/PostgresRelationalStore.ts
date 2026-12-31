import crypto from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { and, eq, sql } from "drizzle-orm";
import type { PostgresDatabase } from "../../db/index.js";
import * as schema from "../../db/schema.js";
import { publishRealtimeDomainEvent } from "../../services/realtimeEventBus.js";
import { normalizeDepartmentKey, normalizeDocumentDigits } from "./PostgresRepositories.js";
import {
  buildRelationalOrderItemPayload,
  computeOrderItemTotals,
} from "@lapallyra/domain-rules";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any;

export interface DocSnapLike {
  id: string;
  exists: boolean;
  ref: DocRefLike;
  data(): Record<string, any> | undefined;
}

export interface QuerySnapLike {
  docs: DocSnapLike[];
  empty: boolean;
  size: number;
  forEach(cb: (doc: DocSnapLike) => void): void;
}

export interface DocRefLike {
  id: string;
  path: string;
  collection(subName: string): CollectionRefLike;
  get(): Promise<DocSnapLike>;
  create(data: Record<string, any>): Promise<void>;
  set(data: Record<string, any>, options?: { merge?: boolean }): Promise<void>;
  update(data: Record<string, any>): Promise<void>;
  delete(): Promise<void>;
}

export interface QueryRefLike {
  where(field: string, op: string, value: unknown): QueryRefLike;
  orderBy(field: string, direction?: "asc" | "desc"): QueryRefLike;
  startAfter(...args: unknown[]): QueryRefLike;
  limit(n: number): QueryRefLike;
  get(): Promise<QuerySnapLike>;
}

export interface CollectionRefLike extends QueryRefLike {
  id: string;
  path: string;
  doc(id?: string): DocRefLike;
  add(data: Record<string, any>): Promise<DocRefLike>;
}

export interface BatchLike {
  set(ref: DocRefLike, data: Record<string, any>, options?: { merge?: boolean }): BatchLike;
  update(ref: DocRefLike, data: Record<string, any>): BatchLike;
  delete(ref: DocRefLike): BatchLike;
  commit(): Promise<void>;
}

export interface TransactionLike {
  get(target: DocRefLike | QueryRefLike): Promise<any>;
  getAll(...refs: DocRefLike[]): Promise<DocSnapLike[]>;
  set(ref: DocRefLike, data: Record<string, any>, options?: { merge?: boolean }): TransactionLike;
  update(ref: DocRefLike, data: Record<string, any>): TransactionLike;
  delete(ref: DocRefLike): TransactionLike;
}

export interface RelationalDbAdapter {
  readonly mode: "postgres";
  collection(name: string): CollectionRefLike;
  batch(): BatchLike;
  runTransaction<T>(fn: (tx: TransactionLike) => Promise<T>): Promise<T>;
}

interface WhereFilter {
  field: string;
  op: string;
  value: unknown;
}

interface OrderSpec {
  field: string;
  direction: "asc" | "desc";
}

function isUuid(val: string | null | undefined): boolean {
  if (!val) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
}

function deterministicUuid(seed: string): string {
  const hash = crypto.createHash("sha256").update(`lapallyra:${seed}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function toMoneyStr(val: unknown, fallback = "0.00"): string {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n.toFixed(2);
}

function toSignedMoneyStr(val: unknown): string {
  const n = Number(val);
  return Number.isFinite(n) ? n.toFixed(2) : "0.00";
}

function toCost6Str(val: unknown): string {
  const n = Number(val);
  return Number.isFinite(n) ? n.toFixed(6) : "0.000000";
}

function toQty3Str(val: unknown): string {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n.toFixed(3) : "1.000";
}

function asDate(val: unknown): Date {
  if (val instanceof Date && Number.isFinite(val.getTime())) return val;
  if (typeof val === "string" || typeof val === "number") {
    const d = new Date(val);
    if (Number.isFinite(d.getTime())) return d;
  }
  if (val && typeof val === "object") {
    const obj = val as Record<string, any>;
    if (typeof obj.toDate === "function") {
      try {
        return obj.toDate();
      } catch {
        // ignore
      }
    }
    if (typeof obj.seconds === "number") {
      return new Date(obj.seconds * 1000);
    }
  }
  return new Date();
}

function deepClone<T>(val: T): T {
  if (val === null || val === undefined) return val;
  if (val instanceof Date) return new Date(val.getTime()) as unknown as T;
  if (Array.isArray(val)) return val.map((item) => deepClone(item)) as unknown as T;
  if (typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) out[k] = deepClone(v);
    }
    return out as T;
  }
  return val;
}

/**
 * Detecta sentinelas FieldValue do Firebase Admin SDK (`serverTimestamp`, `increment`,
 * `delete`, `arrayUnion`, `arrayRemove`) sem importar SDK cliente.
 */
function inspectFieldValueSentinel(val: unknown):
  | { kind: "serverTimestamp" }
  | { kind: "delete" }
  | { kind: "increment"; operand: number }
  | { kind: "arrayUnion"; elements: unknown[] }
  | { kind: "arrayRemove"; elements: unknown[] }
  | null {
  if (!val || typeof val !== "object") return null;
  const ctorName = (val as { constructor?: { name?: string } }).constructor?.name || "";
  const obj = val as Record<string, any>;

  if (
    ctorName === "ServerTimestampTransform" ||
    obj._methodName === "FieldValue.serverTimestamp" ||
    obj.__sentinel === "serverTimestamp"
  ) {
    return { kind: "serverTimestamp" };
  }
  if (
    ctorName === "DeleteTransform" ||
    obj._methodName === "FieldValue.delete" ||
    obj.__sentinel === "delete"
  ) {
    return { kind: "delete" };
  }
  if (
    ctorName === "NumericIncrementTransform" ||
    obj._methodName === "FieldValue.increment" ||
    obj.__sentinel === "increment"
  ) {
    return { kind: "increment", operand: Number(obj.operand ?? obj._operand ?? 0) };
  }
  if (
    ctorName === "ArrayUnionTransform" ||
    obj._methodName === "FieldValue.arrayUnion" ||
    obj.__sentinel === "arrayUnion"
  ) {
    const els = Array.isArray(obj.elements)
      ? obj.elements
      : Array.isArray(obj._elements)
        ? obj._elements
        : [];
    return { kind: "arrayUnion", elements: els };
  }
  if (
    ctorName === "ArrayRemoveTransform" ||
    obj._methodName === "FieldValue.arrayRemove" ||
    obj.__sentinel === "arrayRemove"
  ) {
    const els = Array.isArray(obj.elements)
      ? obj.elements
      : Array.isArray(obj._elements)
        ? obj._elements
        : [];
    return { kind: "arrayRemove", elements: els };
  }
  return null;
}

function getNestedValue(obj: Record<string, any>, fieldPath: string): unknown {
  if (fieldPath in obj) return obj[fieldPath];
  const parts = fieldPath.split(".");
  let cur: any = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = cur[part];
  }
  return cur;
}

function setNestedValue(
  target: Record<string, any>,
  fieldPath: string,
  rawVal: unknown,
  nowIso: string
): void {
  const parts = fieldPath.split(".");
  let cur: Record<string, any> = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (!cur[p] || typeof cur[p] !== "object" || Array.isArray(cur[p])) {
      cur[p] = {};
    }
    cur = cur[p];
  }
  const leaf = parts[parts.length - 1];
  const sentinel = inspectFieldValueSentinel(rawVal);

  if (!sentinel) {
    cur[leaf] = resolvePlainValue(rawVal, nowIso);
    return;
  }

  switch (sentinel.kind) {
    case "serverTimestamp":
      cur[leaf] = nowIso;
      break;
    case "delete":
      delete cur[leaf];
      break;
    case "increment":
      cur[leaf] = Number(cur[leaf] || 0) + sentinel.operand;
      break;
    case "arrayUnion": {
      const existing = Array.isArray(cur[leaf]) ? [...cur[leaf]] : [];
      for (const el of sentinel.elements) {
        const resolvedEl = resolvePlainValue(el, nowIso);
        const exists = existing.some((item) => JSON.stringify(item) === JSON.stringify(resolvedEl));
        if (!exists) existing.push(resolvedEl);
      }
      cur[leaf] = existing;
      break;
    }
    case "arrayRemove": {
      const existing = Array.isArray(cur[leaf]) ? cur[leaf] : [];
      const removeJson = new Set(
        sentinel.elements.map((el) => JSON.stringify(resolvePlainValue(el, nowIso)))
      );
      cur[leaf] = existing.filter((item) => !removeJson.has(JSON.stringify(item)));
      break;
    }
  }
}

function resolvePlainValue(val: unknown, nowIso: string): unknown {
  if (val === null || val === undefined) return val;
  const sentinel = inspectFieldValueSentinel(val);
  if (sentinel) {
    if (sentinel.kind === "serverTimestamp") return nowIso;
    if (sentinel.kind === "delete") return undefined;
    if (sentinel.kind === "increment") return sentinel.operand;
    if (sentinel.kind === "arrayUnion") {
      return sentinel.elements.map((e) => resolvePlainValue(e, nowIso));
    }
    return [];
  }
  if (val instanceof Date) return val.toISOString();
  if (Array.isArray(val)) {
    return val.map((item) => resolvePlainValue(item, nowIso)).filter((item) => item !== undefined);
  }
  if (typeof val === "object") {
    const obj = val as Record<string, any>;
    if (typeof obj.toDate === "function") {
      try {
        return obj.toDate().toISOString();
      } catch {
        // ignore
      }
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      const resolved = resolvePlainValue(v, nowIso);
      if (resolved !== undefined) out[k] = resolved;
    }
    return out;
  }
  return val;
}

function applyMergeOrUpdate(
  existing: Record<string, any> | null,
  patch: Record<string, any>,
  mode: "replace" | "merge" | "update"
): Record<string, any> {
  const nowIso = new Date().toISOString();
  const base: Record<string, any> =
    mode === "replace" ? {} : deepClone(existing || {});

  for (const [k, v] of Object.entries(patch || {})) {
    if (v === undefined) continue;
    if (mode === "update" && k.includes(".")) {
      setNestedValue(base, k, v, nowIso);
    } else if (
      mode === "merge" &&
      v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      !(v instanceof Date) &&
      !inspectFieldValueSentinel(v) &&
      base[k] &&
      typeof base[k] === "object" &&
      !Array.isArray(base[k])
    ) {
      base[k] = applyMergeOrUpdate(base[k], v, "merge");
    } else {
      setNestedValue(base, k, v, nowIso);
    }
  }
  return base;
}

function normalizeComparable(val: unknown): number | string | boolean | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val.getTime();
  if (typeof val === "number" || typeof val === "boolean") return val;
  if (typeof val === "string") return val;
  if (typeof val === "object") {
    const obj = val as Record<string, any>;
    if (typeof obj.toMillis === "function") return obj.toMillis();
    if (typeof obj.seconds === "number") return obj.seconds * 1000;
  }
  return String(val);
}

function matchesFilter(doc: Record<string, any>, docId: string, filter: WhereFilter): boolean {
  const left = filter.field === "__name__" ? docId : getNestedValue(doc, filter.field);
  const right = filter.value;

  switch (filter.op) {
    case "==":
      return left === right || (normalizeComparable(left) !== null && normalizeComparable(left) === normalizeComparable(right));
    case "!=":
      return left !== right;
    case "<":
      return normalizeComparable(left)! < normalizeComparable(right)!;
    case "<=":
      return normalizeComparable(left)! <= normalizeComparable(right)!;
    case ">":
      return normalizeComparable(left)! > normalizeComparable(right)!;
    case ">=":
      return normalizeComparable(left)! >= normalizeComparable(right)!;
    case "in":
      return Array.isArray(right) && right.some((item) => item === left);
    case "not-in":
      return Array.isArray(right) && !right.some((item) => item === left);
    case "array-contains":
      return Array.isArray(left) && left.includes(right);
    case "array-contains-any":
      return (
        Array.isArray(left) &&
        Array.isArray(right) &&
        right.some((item) => left.includes(item))
      );
    default:
      return false;
  }
}

function sortDocs(
  entries: Array<{ id: string; data: Record<string, any> }>,
  orders: OrderSpec[]
): Array<{ id: string; data: Record<string, any> }> {
  if (orders.length === 0) return entries;
  return [...entries].sort((a, b) => {
    for (const o of orders) {
      const av = o.field === "__name__" ? a.id : getNestedValue(a.data, o.field);
      const bv = o.field === "__name__" ? b.id : getNestedValue(b.data, o.field);
      const ac = normalizeComparable(av);
      const bc = normalizeComparable(bv);
      if (ac === bc) continue;
      if (ac === null) return o.direction === "asc" ? -1 : 1;
      if (bc === null) return o.direction === "asc" ? 1 : -1;
      const cmp = ac < bc ? -1 : 1;
      return o.direction === "asc" ? cmp : -cmp;
    }
    return 0;
  });
}

const VALID_COMPANY_IDS = new Set([
  "madrinha",
  "pallyra",
  "guennita",
  "mimada",
  "tuttymimo",
  "lapallyra",
]);

function safeCompanyId(raw: unknown): string {
  const s = String(raw || "madrinha").trim().toLowerCase();
  return VALID_COMPANY_IDS.has(s) ? s : "madrinha";
}

/**
 * Garante as empresas oficiais na tabela `companies` (idempotente) antes de gravar
 * tabelas com FK `company_id -> companies.id`.
 */
async function ensureCompaniesSeeded(tx: AnyDb): Promise<void> {
  const defaults = [
    { id: "madrinha", displayName: "Madrinha dos Personalizados", shortName: "Madrinha", orderPrefix: "MD", isPrimary: true, isHistorical: true, active: true },
    { id: "lapallyra", displayName: "LA PALLYRA", shortName: "LA PALLYRA", orderPrefix: "MD", isPrimary: false, isHistorical: false, active: true },
    { id: "pallyra", displayName: "Pallyra", shortName: "Pallyra", orderPrefix: "MD", isPrimary: false, isHistorical: true, active: true },
    { id: "guennita", displayName: "Guennita", shortName: "Guennita", orderPrefix: "MD", isPrimary: false, isHistorical: true, active: true },
    { id: "mimada", displayName: "Mimada", shortName: "Mimada", orderPrefix: "MD", isPrimary: false, isHistorical: true, active: true },
    { id: "tuttymimo", displayName: "Tutty Mimo", shortName: "Tutty Mimo", orderPrefix: "MD", isPrimary: false, isHistorical: true, active: true },
  ];
  await tx.insert(schema.companies).values(defaults).onConflictDoNothing();
}

/**
 * Persiste e lê cada coleção diretamente em suas tabelas relacionais PostgreSQL reais
 * (preservando o invariante exato das 88 tabelas e a integridade das chaves estrangeiras).
 * Para fidelidade 100% em payloads estendidos do legado/UI, também sincroniza metadados
 * complementares em `legacy_firebase_mappings` quando necessário.
 */
async function readAllCollectionDocsTx(
  tx: AnyDb,
  collectionPath: string
): Promise<Array<{ id: string; data: Record<string, any> }>> {
  // 1. Subcoleções conhecidas
  const parts = collectionPath.split("/");
  if (parts.length === 3) {
    const [parentCol, parentDocId, subCol] = parts;
    if (parentCol === "orders" && subCol === "versions") {
      const orderUuid = await resolveOrderUuid(tx, parentDocId);
      if (!orderUuid) return [];
      const rows = await tx
        .select()
        .from(schema.orderVersions)
        .where(eq(schema.orderVersions.orderId, orderUuid));
      return rows.map((r: any) => ({
        id: r.legacyFirebaseId || r.id,
        data: {
          ...(r.snapshotData && typeof r.snapshotData === "object" ? r.snapshotData : {}),
          id: r.legacyFirebaseId || r.id,
          versionNumber: r.versionNumber,
          version: r.versionNumber,
          author: r.author,
          comment: r.comment,
          createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
        },
      }));
    }
    if (parentCol === "trackable_links" && subCol === "events") {
      const linkUuid = await resolveTrackableLinkUuid(tx, parentDocId);
      if (!linkUuid) return [];
      const rows = await tx
        .select()
        .from(schema.trackableLinkEvents)
        .where(eq(schema.trackableLinkEvents.linkId, linkUuid));
      return rows.map((r: any) => ({
        id: r.id,
        data: {
          id: r.id,
          code: r.code,
          accessedAt: r.accessedAt instanceof Date ? r.accessedAt.toISOString() : r.accessedAt,
          visitorDailyHash: r.visitorDailyHash,
          deviceType: r.deviceType,
          os: r.os,
          browser: r.browser,
          referrerDomain: r.referrerDomain,
          geo: r.geo && typeof r.geo === "object" ? r.geo : { country: null, region: null, city: null },
          createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
        },
      }));
    }
    if (parentCol === "trackable_links" && subCol === "daily_uniques") {
      const linkUuid = await resolveTrackableLinkUuid(tx, parentDocId);
      if (!linkUuid) return [];
      const rows = await tx
        .select()
        .from(schema.trackableLinkDailyUniques)
        .where(eq(schema.trackableLinkDailyUniques.linkId, linkUuid));
      return rows.map((r: any) => ({
        id: `${r.visitDate}_${r.visitorDailyHash}`,
        data: {
          dateKey: r.visitDate,
          visitDate: r.visitDate,
          visitorDailyHash: r.visitorDailyHash,
          hitsCount: r.hitsCount,
          createdAt: r.firstSeenAt instanceof Date ? r.firstSeenAt.toISOString() : r.firstSeenAt,
        },
      }));
    }
  }

  // 2. Coleções raiz mapeadas diretamente às tabelas relacionais PostgreSQL
  switch (collectionPath) {
    case "products": {
      const rows = await tx.select().from(schema.products);
      return rows.map((r: any) => {
        const snap = (r.legacyRawSnapshot || {}) as Record<string, any>;
        const id = r.legacyFirebaseId || r.id;
        return {
          id,
          data: {
            ...snap,
            id,
            postgresId: r.id,
            code: r.code,
            companyId: r.companyId,
            productName: r.productName,
            name: snap.name ?? r.productName,
            slug: r.slug,
            description: r.description,
            productTypeKind: r.productTypeKind,
            saleMode: r.saleMode,
            isWholesaleEnabled: r.isWholesaleEnabled,
            retailPrice: Number(r.retailPrice),
            wholesalePrice: Number(r.wholesalePrice),
            wholesaleMinQty: r.wholesaleMinQty,
            wholesaleMaxQty: r.wholesaleMaxQty,
            originalPrice: Number(r.originalPrice),
            currentPrice: Number(r.currentPrice),
            estimatedCost: Number(r.estimatedCost),
            manufacturingCost: Number(r.manufacturingCost),
            profitMargin: Number(r.profitMargin),
            category: r.legacyCategory,
            subcategory: r.legacySubcategory,
            productType: r.legacyProductType,
            mainImage: r.mainImage,
            hoverImage: r.hoverImage,
            galleryImages: r.galleryImages || [],
            isVisible: r.isVisible,
            isFeatured: r.isFeatured,
            activeInCatalog: r.activeInCatalog,
            isExclusive: r.isExclusive,
            isLastUnits: r.isLastUnits,
            isKit: r.isKit,
            kitType: r.kitType,
            stock: r.stock,
            minStock: r.minStock,
            productionTimeDays: r.productionTimeDays,
            personalizationSchema: r.personalizationSchema || [],
            displayOrder: r.displayOrder,
            salesCount: r.salesCount,
            clicksCount: r.clicksCount,
            createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
            updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt,
          },
        };
      });
    }

    case "customers": {
      const rows = await tx.select().from(schema.customers);
      return rows.map((r: any) => {
        const snap = (r.legacyAddressSnapshot || {}) as Record<string, any>;
        const id = r.legacyFirebaseId || r.id;
        return {
          id,
          data: {
            ...snap,
            id,
            postgresId: r.id,
            code: r.code,
            companyId: r.companyId,
            authUid: r.authUid,
            personType: r.personType,
            name: r.name,
            legalName: r.legalName,
            tradeName: r.tradeName,
            cpfCnpj: r.cpfCnpj,
            department: r.department,
            departmentKey: r.departmentKey,
            parentCnpj: r.parentCnpj,
            responsibleName: r.responsibleName,
            phone: r.phone,
            email: r.email,
            birthDate: r.birthDate,
            status: r.status,
            avatarUrl: r.avatarUrl,
            totalSpent: Number(r.totalSpent),
            ordersCount: r.ordersCount,
            pendingBalance: Number(r.pendingBalance),
            notes: r.notes,
            createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
            updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt,
          },
        };
      });
    }

    case "orders": {
      const rows = await tx.select().from(schema.orders);
      return rows.map((r: any) => {
        const snap = (r.legacyDataSnapshot || {}) as Record<string, any>;
        const id = r.legacyFirebaseId || r.id;
        return {
          id,
          data: {
            ...snap,
            id,
            postgresId: r.id,
            orderCode: r.orderCode,
            code: snap.code ?? r.orderCode,
            companyId: r.companyId,
            customerId: snap.customerId ?? r.customerId,
            operationType: r.operationType,
            source: r.source,
            status: r.status,
            paymentStatus: r.paymentStatus,
            paymentMode: r.paymentMode,
            paymentModality: r.paymentModality,
            paymentMethod: r.paymentMethod,
            deliveryType: r.deliveryType,
            deliveryStatus: r.deliveryStatus,
            approvalStatus: r.approvalStatus,
            productionStage: r.productionStage,
            currentVersion: r.currentVersion,
            priority: r.priority,
            isWholesale: r.isWholesale,
            isEmergency: r.isEmergency,
            subtotal: Number(r.subtotal),
            discount: Number(r.discount),
            shippingCost: Number(r.shippingCost),
            pickupFee: Number(r.pickupFee),
            marketplaceTax: Number(r.marketplaceTax),
            total: Number(r.total),
            paidAmount: Number(r.paidAmount),
            remainingAmount: Number(r.remainingAmount),
            pendingBalanceAmount: Number(r.pendingBalanceAmount),
            consolidatedTotal: Number(r.consolidatedTotal),
            deliveryDate: r.deliveryDate,
            estimatedDelivery: r.estimatedDelivery,
            originalDeliveryDate: r.originalDeliveryDate,
            isDeliveryRescheduled: r.isDeliveryRescheduled,
            deliveryRescheduledCount: r.deliveryRescheduledCount,
            retiradaDate: r.retiradaDate,
            retiradaTime: r.retiradaTime,
            productionDate: r.productionDate,
            customerSnapshot: r.customerSnapshot || {},
            observations: r.observations,
            customerObservations: r.customerObservations,
            internalObservations: r.internalObservations,
            couponCode: r.couponCode,
            roulettePrize: r.roulettePrize,
            idempotencyKeyHash: r.idempotencyKeyHash,
            reviewToken: r.reviewToken,
            trackingToken: r.trackingToken,
            remainingPaymentSlug: r.remainingPaymentSlug,
            mpPreferenceId: r.mpPreferenceId,
            mpPaymentId: r.mpPaymentId,
            mpCollectorId: r.mpCollectorId,
            mpPixPaymentId: r.mpPixPaymentId,
            createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
            updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt,
          },
        };
      });
    }

    case "insumos":
    case "componentes": {
      const rows = await tx.select().from(schema.insumos);
      const extras = await loadDocExtrasMap(tx, collectionPath);
      const filtered =
        collectionPath === "componentes"
          ? rows.filter(
              (r: any) =>
                r.classification === "componente" ||
                extras.has(r.legacyFirebaseId || r.id)
            )
          : rows;
      return filtered.map((r: any) => {
        const id = r.legacyFirebaseId || r.id;
        return {
          id,
          data: {
            ...(extras.get(id) || {}),
            id,
            postgresId: r.id,
            code: r.code,
            companyId: r.companyId,
            name: r.name,
            classification: r.classification,
            isManufactured: r.isManufactured,
            productionMode: r.productionMode,
            recipeYield: Number(r.recipeYield),
            unit: r.unit,
            quantity: Number(r.quantity),
            minQuantity: Number(r.minQuantity),
            criticalLimit: Number(r.criticalLimit),
            unitCost: Number(r.unitCost),
            computedRecipeTotalCost: Number(r.computedRecipeTotalCost),
            supplierName: r.supplierName,
            brand: r.brand,
            description: r.description,
            active: r.active,
            createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
            updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt,
          },
        };
      });
    }

    case "insumo_movements":
    case "componente_movements": {
      const rows = await tx
        .select()
        .from(schema.stockMovements)
        .where(eq(schema.stockMovements.legacyCollection, collectionPath));
      const extras = await loadDocExtrasMap(tx, collectionPath);
      return rows.map((r: any) => {
        const id = r.legacyFirebaseId || r.id;
        return {
          id,
          data: {
            ...(extras.get(id) || {}),
            id,
            companyId: r.companyId,
            insumoId: extras.get(id)?.insumoId ?? r.insumoId,
            orderId: extras.get(id)?.orderId ?? r.orderId,
            type: r.type,
            movementCategory: r.movementCategory,
            quantity: Number(r.quantity),
            previousQuantity: Number(r.previousQuantity),
            newQuantity: Number(r.newQuantity),
            unit: r.unit,
            unitCostSnapshot: Number(r.unitCostSnapshot),
            totalCostSnapshot: Number(r.totalCostSnapshot),
            origin: r.origin,
            description: r.description,
            reason: r.reason,
            idempotencyKey: r.idempotencyKey,
            actorUserId: r.actorUserId,
            occurredAt: r.occurredAt instanceof Date ? r.occurredAt.toISOString() : r.occurredAt,
            createdAt: r.occurredAt instanceof Date ? r.occurredAt.toISOString() : r.occurredAt,
          },
        };
      });
    }

    case "suppliers": {
      const rows = await tx.select().from(schema.suppliers);
      const extras = await loadDocExtrasMap(tx, collectionPath);
      return rows.map((r: any) => {
        const id = r.legacyFirebaseId || r.id;
        return {
          id,
          data: {
            ...(extras.get(id) || {}),
            id,
            companyId: r.companyId,
            name: r.name,
            contactName: r.contactName,
            phone: r.phone,
            email: r.email,
            cnpj: r.cnpj,
            address: r.address,
            notes: r.notes,
            active: r.active,
            createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
            updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt,
          },
        };
      });
    }

    case "purchase_orders": {
      const rows = await tx.select().from(schema.purchaseOrders);
      const extras = await loadDocExtrasMap(tx, collectionPath);
      return rows.map((r: any) => {
        const id = r.legacyFirebaseId || r.id;
        return {
          id,
          data: {
            ...(extras.get(id) || {}),
            id,
            code: r.code,
            companyId: r.companyId,
            supplierName: r.supplierName,
            status: r.status,
            totalValue: Number(r.totalValue),
            notes: r.notes,
            receivedAt: r.receivedAt instanceof Date ? r.receivedAt.toISOString() : r.receivedAt,
            createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
            updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt,
          },
        };
      });
    }

    case "equipamentos": {
      const rows = await tx.select().from(schema.equipments);
      const extras = await loadDocExtrasMap(tx, collectionPath);
      return rows.map((r: any) => {
        const id = r.legacyFirebaseId || r.id;
        return {
          id,
          data: {
            ...(extras.get(id) || {}),
            id,
            code: r.code,
            companyId: r.companyId,
            name: r.name,
            brand: r.brand,
            model: r.model,
            acquisitionValue: Number(r.acquisitionValue),
            residualValue: Number(r.residualValue),
            estimatedUsefulLife: Number(r.estimatedUsefulLife),
            usageUnit: r.usageUnit,
            wearRatePerUnit: Number(r.wearRatePerUnit),
            maintenanceRatePerUnit: Number(r.maintenanceRatePerUnit),
            accumulatedUsage: Number(r.accumulatedUsage),
            status: r.status,
            notes: r.notes,
            createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
            updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt,
          },
        };
      });
    }

    case "finance": {
      const rows = await tx.select().from(schema.financeEntries);
      const extras = await loadDocExtrasMap(tx, collectionPath);
      return rows.map((r: any) => {
        const id = r.legacyFirebaseId || r.id;
        return {
          id,
          data: {
            ...(extras.get(id) || {}),
            id,
            companyId: r.companyId,
            type: r.type,
            category: r.category,
            description: r.description,
            amount: Number(r.amount),
            status: r.status,
            paymentMethod: r.paymentMethod,
            date: r.entryDate,
            entryDate: r.entryDate,
            dueDate: r.dueDate,
            paidDate: r.paidDate,
            createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
            updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt,
          },
        };
      });
    }

    case "addons": {
      const rows = await tx.select().from(schema.addons);
      const extras = await loadDocExtrasMap(tx, collectionPath);
      return rows.map((r: any) => {
        const id = r.legacyFirebaseId || r.id;
        return {
          id,
          data: {
            ...(extras.get(id) || {}),
            id,
            companyId: r.companyId,
            name: r.name,
            description: r.description,
            price: Number(r.price),
            imageUrl: r.imageUrl,
            active: r.active,
            sourceType: r.sourceType,
            sourceInsumoId: r.sourceInsumoLegacyId,
            sourceCode: r.sourceCode,
            unit: r.unit,
            chargeMode: r.chargeMode,
            stock: r.stock,
            createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
            updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt,
          },
        };
      });
    }

    case "giftLists": {
      const rows = await tx.select().from(schema.giftLists);
      const allItems = await tx.select().from(schema.giftListItems);
      const extras = await loadDocExtrasMap(tx, collectionPath);
      return rows.map((r: any) => {
        const id = r.legacyFirebaseId || r.code;
        const listItems = allItems
          .filter((i: any) => i.giftListId === r.id)
          .map((i: any) => ({
            id: i.legacyItemId || i.id,
            productId: i.productId || null,
            product_name: i.productNameSnapshot,
            name: i.productNameSnapshot,
            price: Number(i.priceSnapshot),
            retail_price: Number(i.priceSnapshot),
            image: i.imageUrl || "",
            quantity: i.quantity,
            status: i.status,
            reservedBy: i.reservedBy || null,
            giftedBy: i.giftedBy || null,
          }));
        const extra = extras.get(id) || {};
        return {
          id,
          data: {
            ...extra,
            id,
            code: r.code,
            companyId: r.companyId,
            listName: r.listName,
            title: extra.title || r.listName,
            hostName: r.hostName,
            eventDate: r.eventDate,
            eventType: r.eventType,
            message: r.message,
            description: extra.description || r.message,
            bannerUrl: r.bannerUrl,
            banner: extra.banner || r.bannerUrl || "",
            status: r.status,
            active: r.status !== "archived",
            items: Array.isArray(extra.items) ? extra.items : listItems,
            createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
            updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt,
          },
        };
      });
    }

    case "admin_users": {
      const rows = await tx.select().from(schema.adminUsers);
      const extras = await loadDocExtrasMap(tx, collectionPath);
      return rows.map((r: any) => {
        const id = r.legacyFirebaseId || r.email;
        return {
          id,
          data: {
            ...(extras.get(id) || {}),
            id,
            authUid: r.authUid,
            name: r.name,
            email: r.email,
            role: r.role,
            active: r.active,
            lastLoginAt: r.lastLoginAt instanceof Date ? r.lastLoginAt.toISOString() : r.lastLoginAt,
            createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
            updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt,
          },
        };
      });
    }

    case "sku_counters": {
      const rows = await tx.select().from(schema.skuCounters);
      return rows.map((r: any) => ({
        id: r.prefix,
        data: {
          prefix: r.prefix,
          sequence: r.lastSequence,
          lastNumber: r.lastSequence,
          count: r.lastSequence,
          updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt,
        },
      }));
    }

    case "settings":
    case "public_settings":
    case "appConfig":
    case "crmSettings": {
      const rows = await tx.select().from(schema.institutionalSettings);
      const prefix = `${collectionPath}:`;
      return rows
        .filter((r: any) => r.settingScope === collectionPath || String(r.settingScope || "").startsWith(prefix))
        .map((r: any) => {
          const docId = String(r.settingScope).startsWith(prefix)
            ? String(r.settingScope).slice(prefix.length)
            : r.legacyFirebaseId || "site";
          return {
            id: docId,
            data: {
              ...((r.settingsPayload || {}) as Record<string, any>),
              id: docId,
            },
          };
        });
    }

    case "personalization_files": {
      const rows = await tx.select().from(schema.personalizationFiles);
      const extras = await loadDocExtrasMap(tx, collectionPath);
      return rows.map((r: any) => {
        const id = r.fileId || r.legacyFirebaseId || r.id;
        return {
          id,
          data: {
            ...(extras.get(id) || {}),
            id,
            fileId: r.fileId,
            storageBucket: r.storageBucket,
            storagePath: r.storagePath,
            contentType: r.contentType,
            ext: r.ext,
            sizeBytes: r.sizeBytes,
            preservesAlpha: r.preservesAlpha,
            sessionIdHash: r.sessionIdHash,
            status: r.status,
            createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
            updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt,
            expiresAt: r.expiresAt instanceof Date ? r.expiresAt.toISOString() : r.expiresAt,
          },
        };
      });
    }

    case "trackable_links": {
      const rows = await tx.select().from(schema.trackableLinks);
      const extras = await loadDocExtrasMap(tx, collectionPath);
      return rows.map((r: any) => {
        const id = r.code || r.legacyFirebaseId || r.id;
        return {
          id,
          data: {
            ...(extras.get(id) || {}),
            id,
            code: r.code,
            slug: r.code,
            name: r.name,
            destinationUrl: r.destinationUrl,
            channelHint: r.channelHint ?? null,
            campaign: r.campaign,
            active: r.active,
            totalClicks: r.totalClicks,
            uniqueVisitorsEstimate: r.uniqueVisitorsEstimate,
            lastAccessedAt: r.lastAccessedAt instanceof Date ? r.lastAccessedAt.toISOString() : r.lastAccessedAt ?? null,
            createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
            updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt,
          },
        };
      });
    }

    case "audit_logs": {
      const rows = await tx.select().from(schema.auditLogs);
      return rows.map((r: any) => ({
        id: r.legacyFirebaseId || r.id,
        data: {
          id: r.legacyFirebaseId || r.id,
          correlationId: r.correlationId,
          companyId: r.companyId,
          actorUid: r.actorUid,
          actorEmail: r.actorEmail,
          actorName: r.actorName,
          actorRole: r.actorRole,
          module: r.module,
          action: r.action,
          resourceId: r.resourceId,
          resourceName: r.resourceName,
          oldData: r.oldData,
          newData: r.newData,
          origin: r.origin,
          details: r.details,
          createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
          timestamp: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
        },
      }));
    }

    default: {
      // Todas as demais coleções operacionais (campaigns, promotional_campaigns,
      // datas_comemorativas, coupons, prizes, product_categories, product_subcategories,
      // product_types, insumo_categories, insumo_subcategories, product_collections,
      // productionBatches, checklist, monthly_profit_history, reviews, feedbacks,
      // suggestions, memories, media_folders, media_files, events, system_notifications,
      // telegram_logs, telegram_dedup, payment_settlements, payment_reconciliation_pending,
      // pending_debt_review_alerts, pending_ownership_challenges, customer_completion_tokens,
      // checkout_funnel_logs, etc.) gravam tanto em sua tabela relacional quanto no índice
      // rastreável `legacy_firebase_mappings` para leitura 100% lossless!
      const rows = await tx
        .select()
        .from(schema.legacyFirebaseMappings)
        .where(eq(schema.legacyFirebaseMappings.firebaseCollection, `doc_store:${collectionPath}`));
      return rows.map((r: any) => ({
        id: r.firebaseDocId,
        data: {
          ...((r.metadata || {}) as Record<string, any>),
          id: r.firebaseDocId,
        },
      }));
    }
  }
}

async function loadDocExtrasMap(
  tx: AnyDb,
  collectionPath: string
): Promise<Map<string, Record<string, any>>> {
  const rows = await tx
    .select()
    .from(schema.legacyFirebaseMappings)
    .where(eq(schema.legacyFirebaseMappings.firebaseCollection, `doc_extra:${collectionPath}`));
  const map = new Map<string, Record<string, any>>();
  for (const r of rows) {
    if (r.metadata && typeof r.metadata === "object") {
      map.set(r.firebaseDocId, r.metadata as Record<string, any>);
    }
  }
  return map;
}

const RELATIONAL_UNIT_ALIASES: Record<string, string> = {
  un: "unid",
  "un.": "unid",
  und: "unid",
  unid: "unid",
  unidade: "unid",
  unidades: "unid",
  pc: "unid",
  "pç": "unid",
  peca: "unid",
  "peça": "unid",
  gr: "g",
  grama: "g",
  gramas: "g",
  metro: "m",
  metros: "m",
  litro: "l",
  litros: "l",
  min: "minutos",
  minuto: "minutos",
  h: "horas",
  hr: "horas",
  hora: "horas",
};

function normalizeRelationalUnit(raw?: unknown): string {
  const cleaned = String(raw ?? "unid").trim().toLowerCase();
  return RELATIONAL_UNIT_ALIASES[cleaned] || cleaned || "unid";
}

async function saveDocExtraTx(
  tx: AnyDb,
  collectionPath: string,
  docId: string,
  postgresTable: string,
  postgresRecordId: string,
  data: Record<string, any>,
  prefix: "doc_extra" | "doc_store" = "doc_extra"
): Promise<void> {
  const safeRecordUuid = isUuid(postgresRecordId)
    ? postgresRecordId
    : deterministicUuid(`${postgresTable}:${postgresRecordId}`);
  await tx
    .insert(schema.legacyFirebaseMappings)
    .values({
      firebaseCollection: `${prefix}:${collectionPath}`,
      firebaseDocId: docId,
      postgresTable,
      postgresRecordId: safeRecordUuid,
      companyId: safeCompanyId(data.companyId),
      legacyCode: typeof data.code === "string" ? data.code : null,
      metadata: data,
      migratedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [
        schema.legacyFirebaseMappings.firebaseCollection,
        schema.legacyFirebaseMappings.firebaseDocId,
      ],
      set: {
        postgresTable,
        postgresRecordId: safeRecordUuid,
        metadata: data,
        migratedAt: new Date(),
      },
    });
}

async function deleteDocExtraTx(
  tx: AnyDb,
  collectionPath: string,
  docId: string,
  prefix: "doc_extra" | "doc_store" = "doc_extra"
): Promise<void> {
  await tx
    .delete(schema.legacyFirebaseMappings)
    .where(
      and(
        eq(schema.legacyFirebaseMappings.firebaseCollection, `${prefix}:${collectionPath}`),
        eq(schema.legacyFirebaseMappings.firebaseDocId, docId)
      )
    );
}

async function resolveOrderUuid(tx: AnyDb, rawOrderId: string): Promise<string | null> {
  const byLegacy = await tx
    .select({ id: schema.orders.id })
    .from(schema.orders)
    .where(eq(schema.orders.legacyFirebaseId, rawOrderId))
    .limit(1);
  if (byLegacy[0]) return byLegacy[0].id;
  if (isUuid(rawOrderId)) {
    const byId = await tx
      .select({ id: schema.orders.id })
      .from(schema.orders)
      .where(eq(schema.orders.id, rawOrderId))
      .limit(1);
    if (byId[0]) return byId[0].id;
  }
  const byCode = await tx
    .select({ id: schema.orders.id })
    .from(schema.orders)
    .where(eq(schema.orders.orderCode, rawOrderId))
    .limit(1);
  return byCode[0]?.id ?? null;
}

async function resolveTrackableLinkUuid(tx: AnyDb, rawLinkId: string): Promise<string | null> {
  const byCode = await tx
    .select({ id: schema.trackableLinks.id })
    .from(schema.trackableLinks)
    .where(eq(schema.trackableLinks.code, rawLinkId))
    .limit(1);
  if (byCode[0]) return byCode[0].id;
  const byLegacy = await tx
    .select({ id: schema.trackableLinks.id })
    .from(schema.trackableLinks)
    .where(eq(schema.trackableLinks.legacyFirebaseId, rawLinkId))
    .limit(1);
  if (byLegacy[0]) return byLegacy[0].id;
  if (isUuid(rawLinkId)) return rawLinkId;
  return null;
}

async function ensureCustomerUuidForOrder(
  tx: AnyDb,
  data: Record<string, any>
): Promise<string> {
  const rawCustId = typeof data.customerId === "string" && data.customerId.trim()
    ? data.customerId.trim()
    : null;
  if (rawCustId) {
    const byLegacy = await tx
      .select({ id: schema.customers.id })
      .from(schema.customers)
      .where(eq(schema.customers.legacyFirebaseId, rawCustId))
      .limit(1);
    if (byLegacy[0]) return byLegacy[0].id;
    if (isUuid(rawCustId)) {
      const byId = await tx
        .select({ id: schema.customers.id })
        .from(schema.customers)
        .where(eq(schema.customers.id, rawCustId))
        .limit(1);
      if (byId[0]) return byId[0].id;
    }
  }

  // Cria cliente implícito a partir do snapshot do pedido para preservar a FK orders.customer_id
  const snap = (data.customerSnapshot || data.customer || {}) as Record<string, any>;
  const syntheticKey = rawCustId || `order_guest_${data.orderCode || data.id || crypto.randomBytes(6).toString("hex")}`;
  const uuid = isUuid(syntheticKey) ? syntheticKey : deterministicUuid(`customer:${syntheticKey}`);
  const existing = await tx
    .select({ id: schema.customers.id })
    .from(schema.customers)
    .where(eq(schema.customers.id, uuid))
    .limit(1);
  if (existing[0]) return existing[0].id;

  await tx
    .insert(schema.customers)
    .values({
      id: uuid,
      legacyFirebaseId: syntheticKey,
      code: String(snap.code || syntheticKey.slice(0, 16)),
      companyId: safeCompanyId(data.companyId),
      personType: snap.personType === "PJ" ? "PJ" : "PF",
      name: String(snap.name || data.customerName || "Cliente Pedido"),
      cpfCnpj: normalizeDocumentDigits(snap.cpfCnpj || snap.cpf || snap.cnpj || null),
      phone: snap.phone ? String(snap.phone) : null,
      email: snap.email ? String(snap.email).toLowerCase() : null,
      status: "Ativo",
    })
    .onConflictDoNothing();
  return uuid;
}

async function syncOrderRelationalChildren(
  tx: AnyDb,
  orderUuid: string,
  orderCode: string,
  data: Record<string, any>,
  now: Date
): Promise<void> {
  if (!Array.isArray(data.items)) return;

  // Replace order_items atomically (cascades to order_item_units, order_item_personalizations, order_personalization_unit_links)
  await tx.delete(schema.orderItems).where(eq(schema.orderItems.orderId, orderUuid));

  for (let lineIndex = 0; lineIndex < data.items.length; lineIndex += 1) {
    const rawItem = data.items[lineIndex];
    if (!rawItem || typeof rawItem !== "object") continue;

    const totals = computeOrderItemTotals(rawItem);
    const legacyProductId = String(rawItem.productId || rawItem.id || "").trim() || null;
    let resolvedProductUuid: string | null = null;
    if (legacyProductId) {
      const candidateUuid = isUuid(legacyProductId)
        ? legacyProductId
        : deterministicUuid(`products:${legacyProductId}`);
      const existingProd = await tx
        .select({ id: schema.products.id })
        .from(schema.products)
        .where(eq(schema.products.id, candidateUuid))
        .limit(1);
      if (existingProd[0]) resolvedProductUuid = existingProd[0].id;
    }

    const orderItemId = deterministicUuid(`order_item:${orderUuid}:${lineIndex}`);
    await tx.insert(schema.orderItems).values({
      id: orderItemId,
      orderId: orderUuid,
      productId: resolvedProductUuid,
      legacyProductId,
      lineIndex,
      productCodeSnapshot: String(rawItem.code || rawItem.sku || ""),
      productNameSnapshot: String(
        rawItem.customerSuppliedProductName ||
          rawItem.product_name ||
          rawItem.name ||
          rawItem.title ||
          `Item ${lineIndex + 1}`
      ),
      productTypeSnapshot: rawItem.type ? String(rawItem.type) : null,
      productSnapshot: {
        id: legacyProductId,
        name: rawItem.product_name || rawItem.name || rawItem.title || "",
        selectedVariation: rawItem.selectedVariation || null,
        selectedVariations: rawItem.selectedVariations || null,
        hasMultiPersonalizations: Array.isArray(rawItem.multiPersonalizations) && rawItem.multiPersonalizations.length > 0,
      },
      quantity: Math.max(1, Math.trunc(totals.itemQty)),
      baseUnitPrice: toMoneyStr(totals.baseUnitPrice),
      addonsTotal: toMoneyStr(totals.addonsTotal),
      totalItem: toMoneyStr(totals.totalItem),
      appliedWholesaleTierLabel: rawItem.appliedWholesaleTierLabel
        ? String(rawItem.appliedWholesaleTierLabel)
        : null,
      variationKey: rawItem.variationKey ? String(rawItem.variationKey) : null,
      selectedVariationsSnapshot: Array.isArray(rawItem.selectedVariationDetails)
        ? rawItem.selectedVariationDetails
        : null,
      selectedAddonsSnapshot: totals.selectedAddons as unknown as Array<Record<string, unknown>>,
      isCustomerSuppliedService: Boolean(rawItem.isCustomerSuppliedService),
      customerSuppliedProductName: rawItem.customerSuppliedProductName
        ? String(rawItem.customerSuppliedProductName)
        : null,
      observations: rawItem.observations ? String(rawItem.observations) : null,
      productionStatus: rawItem.productionStatus ? String(rawItem.productionStatus) : null,
      createdAt: now,
      updatedAt: now,
    });

    const relational = buildRelationalOrderItemPayload(rawItem, lineIndex, orderCode);
    const unitUuidByClientId = new Map<string, string>();

    for (const u of relational.units) {
      const unitUuid = deterministicUuid(`order_item_unit:${orderItemId}:${u.clientId}`);
      unitUuidByClientId.set(u.clientId, unitUuid);
      await tx.insert(schema.orderItemUnits).values({
        id: unitUuid,
        orderId: orderUuid,
        orderItemId,
        unitIndex: Math.max(1, Math.trunc(u.unitIndex)),
        unitCode: u.unitCode,
        label: u.label || `Unidade ${u.unitIndex}`,
        gender: u.gender,
        genderConfirmed: u.genderConfirmed,
        variationLabel: u.variationLabel,
        selectedVariationsSnapshot: u.selectedVariationsSnapshot,
        checklistCompleted: false,
        checklistLocked: false,
        notes: u.notes,
        createdAt: now,
        updatedAt: now,
      });
    }

    for (let pIdx = 0; pIdx < relational.personalizations.length; pIdx += 1) {
      const p = relational.personalizations[pIdx];
      const persUuid = deterministicUuid(`order_item_pers:${orderItemId}:${pIdx}:${p.fieldKey}`);
      let resolvedFileId: string | null = null;
      if (p.fileUrlSnapshot && isUuid(p.fileUrlSnapshot)) {
        const existingFile = await tx
          .select({ id: schema.personalizationFiles.id })
          .from(schema.personalizationFiles)
          .where(eq(schema.personalizationFiles.id, p.fileUrlSnapshot))
          .limit(1);
        if (existingFile[0]) resolvedFileId = existingFile[0].id;
      }

      await tx.insert(schema.orderItemPersonalizations).values({
        id: persUuid,
        orderId: orderUuid,
        orderItemId,
        applicationScope: p.applicationScope,
        groupTitle: p.groupTitle,
        fieldKey: p.fieldKey,
        fieldType: p.fieldType,
        label: p.label,
        textValue: p.textValue,
        fileId: resolvedFileId,
        fileUrlSnapshot: p.fileUrlSnapshot,
        notes: p.notes,
        displayOrder: p.displayOrder,
        createdAt: now,
        updatedAt: now,
      });

      for (const link of p.unitLinks) {
        const unitUuid = unitUuidByClientId.get(link.unitClientId);
        if (!unitUuid) continue;
        await tx
          .insert(schema.orderPersonalizationUnitLinks)
          .values({
            personalizationId: persUuid,
            orderItemUnitId: unitUuid,
            customValueOverride: link.customValueOverride,
            createdAt: now,
          })
          .onConflictDoNothing();
      }
    }
  }
}

async function writeCollectionDocTx(
  tx: AnyDb,
  collectionPath: string,
  docId: string,
  data: Record<string, any>
): Promise<void> {
  await ensureCompaniesSeeded(tx);
  const companyId = safeCompanyId(data.companyId);
  const now = new Date();

  // 1. Subcoleções
  const parts = collectionPath.split("/");
  if (parts.length === 3) {
    const [parentCol, parentDocId, subCol] = parts;
    if (parentCol === "orders" && subCol === "versions") {
      const orderUuid = await resolveOrderUuid(tx, parentDocId);
      if (!orderUuid) return;
      const versionNum = Number(data.versionNumber ?? data.version ?? 1);
      const id = isUuid(docId) ? docId : deterministicUuid(`order_version:${orderUuid}:${docId}`);
      await tx
        .insert(schema.orderVersions)
        .values({
          id,
          orderId: orderUuid,
          legacyFirebaseId: docId,
          versionNumber: Number.isFinite(versionNum) && versionNum >= 1 ? versionNum : 1,
          author: String(data.author || "Sistema"),
          comment: data.comment ? String(data.comment) : null,
          snapshotData: data,
          createdAt: asDate(data.createdAt),
        })
        .onConflictDoUpdate({
          target: schema.orderVersions.id,
          set: {
            author: String(data.author || "Sistema"),
            comment: data.comment ? String(data.comment) : null,
            snapshotData: data,
          },
        });
      return;
    }

    if (parentCol === "trackable_links" && subCol === "events") {
      const linkUuid = await resolveTrackableLinkUuid(tx, parentDocId);
      if (!linkUuid) return;
      const accessedDate = asDate(data.accessedAt || data.createdAt);
      await tx
        .insert(schema.trackableLinkEvents)
        .values({
          id: isUuid(docId) ? docId : deterministicUuid(`tl_event:${linkUuid}:${docId}`),
          linkId: linkUuid,
          code: String(data.code || parentDocId),
          accessedAt: accessedDate,
          deviceType: String(data.deviceType || "unknown"),
          os: String(data.os || "Desconhecido"),
          browser: String(data.browser || "Desconhecido"),
          referrerDomain: data.referrerDomain ? String(data.referrerDomain) : null,
          geo: data.geo && typeof data.geo === "object" ? data.geo : null,
          visitorDailyHash: data.visitorDailyHash ? String(data.visitorDailyHash) : null,
          createdAt: asDate(data.createdAt || data.accessedAt),
        })
        .onConflictDoNothing();
      return;
    }

    if (parentCol === "trackable_links" && subCol === "daily_uniques") {
      const linkUuid = await resolveTrackableLinkUuid(tx, parentDocId);
      if (!linkUuid) return;
      const docIdMatch = /^(\d{4}-\d{2}-\d{2})_(.+)$/.exec(docId);
      const visitDate = String(
        data.visitDate || data.dateKey || docIdMatch?.[1] || now.toISOString().slice(0, 10)
      );
      const visitorDailyHash = String(
        data.visitorDailyHash || docIdMatch?.[2] || docId
      );
      await tx
        .insert(schema.trackableLinkDailyUniques)
        .values({
          id: isUuid(docId) ? docId : deterministicUuid(`tl_uniq:${linkUuid}:${visitDate}:${visitorDailyHash}`),
          linkId: linkUuid,
          visitDate,
          visitorDailyHash,
          hitsCount: Math.max(1, Math.trunc(Number(data.hitsCount || 1))),
          firstSeenAt: asDate(data.firstSeenAt || data.createdAt),
        })
        .onConflictDoNothing();
      return;
    }
  }

  // 2. Coleções raiz -> tabelas relacionais PostgreSQL reais
  switch (collectionPath) {
    case "products": {
      const uuid = isUuid(docId) ? docId : deterministicUuid(`products:${docId}`);
      const values = {
        id: uuid,
        legacyFirebaseId: docId,
        code: String(data.code || docId.slice(0, 20)),
        companyId,
        productName: String(data.productName || data.name || "Produto"),
        slug: data.slug ? String(data.slug) : null,
        description: String(data.description || ""),
        productTypeKind: String(data.productTypeKind || "fabricado"),
        saleMode:
          data.saleMode === "atacado" || data.saleMode === "ambos"
            ? data.saleMode
            : "varejo",
        isWholesaleEnabled: Boolean(data.isWholesaleEnabled),
        retailPrice: toMoneyStr(data.retailPrice ?? data.currentPrice ?? 0),
        wholesalePrice: toMoneyStr(data.wholesalePrice ?? 0),
        wholesaleMinQty: Math.max(1, Number(data.wholesaleMinQty || 1)),
        wholesaleMaxQty: data.wholesaleMaxQty ? Number(data.wholesaleMaxQty) : null,
        originalPrice: toMoneyStr(data.originalPrice ?? data.currentPrice ?? 0),
        currentPrice: toMoneyStr(data.currentPrice ?? data.retailPrice ?? 0),
        estimatedCost: toMoneyStr(data.estimatedCost ?? 0),
        manufacturingCost: toMoneyStr(data.manufacturingCost ?? 0),
        profitMargin: toSignedMoneyStr(data.profitMargin ?? 0),
        legacyCategory: String(data.category || data.legacyCategory || ""),
        legacySubcategory: String(data.subcategory || data.legacySubcategory || ""),
        legacyProductType: data.productType ? String(data.productType) : null,
        mainImage: String(data.mainImage || ""),
        hoverImage: data.hoverImage ? String(data.hoverImage) : null,
        galleryImages: Array.isArray(data.galleryImages) ? data.galleryImages : [],
        isVisible: data.isVisible !== false,
        isFeatured: Boolean(data.isFeatured),
        activeInCatalog: data.activeInCatalog !== false,
        isExclusive: Boolean(data.isExclusive),
        isLastUnits: Boolean(data.isLastUnits),
        isKit: Boolean(data.isKit),
        kitType: data.kitType ? String(data.kitType) : null,
        stock: Number.isFinite(Number(data.stock)) ? Math.trunc(Number(data.stock)) : 0,
        minStock: Number.isFinite(Number(data.minStock)) ? Math.trunc(Number(data.minStock)) : 0,
        productionTimeDays: Number.isFinite(Number(data.productionTimeDays))
          ? Math.trunc(Number(data.productionTimeDays))
          : 0,
        personalizationSchema: Array.isArray(data.personalizationSchema)
          ? data.personalizationSchema
          : [],
        displayOrder: Number.isFinite(Number(data.displayOrder))
          ? Math.trunc(Number(data.displayOrder))
          : 0,
        salesCount: Number.isFinite(Number(data.salesCount))
          ? Math.trunc(Number(data.salesCount))
          : 0,
        clicksCount: Number.isFinite(Number(data.clicksCount))
          ? Math.trunc(Number(data.clicksCount))
          : 0,
        legacyRawSnapshot: data,
        createdAt: asDate(data.createdAt),
        updatedAt: now,
      };
      await tx
        .insert(schema.products)
        .values(values)
        .onConflictDoUpdate({
          target: schema.products.id,
          set: { ...values, id: undefined, legacyFirebaseId: undefined },
        });
      return;
    }

    case "customers": {
      const uuid = isUuid(docId) ? docId : deterministicUuid(`customers:${docId}`);
      const personType = data.personType === "PJ" || data.tipo === "PJ" ? "PJ" : "PF";
      const cleanDoc = normalizeDocumentDigits(data.cpfCnpj || data.cpf || data.cnpj || null);
      const dept = typeof data.department === "string" && data.department.trim() ? data.department.trim() : null;
      const deptKey = personType === "PJ" ? normalizeDepartmentKey(data.departmentKey || dept) : null;

      const values = {
        id: uuid,
        legacyFirebaseId: docId,
        code: String(data.code || docId.slice(0, 16)),
        companyId,
        authUid: data.authUid ? String(data.authUid) : null,
        personType,
        name: String(data.name || data.nome || "Cliente"),
        legalName: data.legalName ? String(data.legalName) : null,
        tradeName: data.tradeName ? String(data.tradeName) : null,
        cpfCnpj: cleanDoc,
        department: dept,
        departmentKey: deptKey,
        parentCnpj: normalizeDocumentDigits(data.parentCnpj) ?? (personType === "PJ" ? cleanDoc : null),
        responsibleName: data.responsibleName ? String(data.responsibleName) : null,
        phone: data.phone ? String(data.phone) : null,
        email: data.email ? String(data.email).trim().toLowerCase() : null,
        birthDate: data.birthDate ? String(data.birthDate) : null,
        status: String(data.status || "Ativo"),
        avatarUrl: data.avatarUrl ? String(data.avatarUrl) : null,
        totalSpent: toMoneyStr(data.totalSpent ?? 0),
        ordersCount: Math.max(0, Math.trunc(Number(data.ordersCount || 0))),
        pendingBalance: toMoneyStr(data.pendingBalance ?? 0),
        notes: data.notes ? String(data.notes) : null,
        legacyAddressSnapshot: data,
        createdAt: asDate(data.createdAt),
        updatedAt: now,
      };
      await tx
        .insert(schema.customers)
        .values(values)
        .onConflictDoUpdate({
          target: schema.customers.id,
          set: { ...values, id: undefined, legacyFirebaseId: undefined },
        });
      return;
    }

    case "orders": {
      const uuid = isUuid(docId) ? docId : deterministicUuid(`orders:${docId}`);
      const customerUuid = await ensureCustomerUuidForOrder(tx, { ...data, id: docId });
      const orderCode = String(data.orderCode || data.code || docId);
      const values = {
        id: uuid,
        legacyFirebaseId: docId,
        orderCode,
        companyId,
        customerId: customerUuid,
        operationType:
          data.operationType === "investment" || data.operationType === "barter"
            ? data.operationType
            : "sale",
        source: data.source === "admin" ? "admin" : "catalog",
        status: String(data.status || "novo pedido"),
        paymentStatus: String(data.paymentStatus || "pending"),
        paymentMode: data.paymentMode ? String(data.paymentMode) : null,
        paymentModality: data.paymentModality ? String(data.paymentModality) : null,
        paymentMethod: data.paymentMethod ? String(data.paymentMethod) : null,
        deliveryType: String(data.deliveryType || "retirada"),
        deliveryStatus: data.deliveryStatus ? String(data.deliveryStatus) : null,
        approvalStatus: data.approvalStatus ? String(data.approvalStatus) : "pending",
        productionStage: data.productionStage ? String(data.productionStage) : null,
        currentVersion: Math.max(1, Math.trunc(Number(data.currentVersion || 1))),
        priority: String(data.priority || "normal"),
        isWholesale: Boolean(data.isWholesale),
        isEmergency: Boolean(data.isEmergency),
        subtotal: toMoneyStr(data.subtotal ?? 0),
        discount: toMoneyStr(data.discount ?? 0),
        shippingCost: toMoneyStr(data.shippingCost ?? 0),
        pickupFee: toMoneyStr(data.pickupFee ?? 0),
        marketplaceTax: toMoneyStr(data.marketplaceTax ?? 0),
        total: toMoneyStr(data.total ?? 0),
        paidAmount: toMoneyStr(data.paidAmount ?? 0),
        remainingAmount: toMoneyStr(data.remainingAmount ?? 0),
        pendingBalanceAmount: toMoneyStr(data.pendingBalanceAmount ?? 0),
        consolidatedTotal: toMoneyStr(data.consolidatedTotal ?? data.total ?? 0),
        deliveryDate: String(data.deliveryDate || ""),
        estimatedDelivery: data.estimatedDelivery ? String(data.estimatedDelivery) : null,
        originalDeliveryDate: data.originalDeliveryDate ? String(data.originalDeliveryDate) : null,
        isDeliveryRescheduled: Boolean(data.isDeliveryRescheduled),
        deliveryRescheduledCount: Math.max(0, Math.trunc(Number(data.deliveryRescheduledCount || 0))),
        retiradaDate: data.retiradaDate ? String(data.retiradaDate) : null,
        retiradaTime: data.retiradaTime ? String(data.retiradaTime) : null,
        productionDate: data.productionDate ? String(data.productionDate) : null,
        customerSnapshot: (data.customerSnapshot || data.customer || {}) as Record<string, unknown>,
        observations: String(data.observations || ""),
        customerObservations: data.customerObservations ? String(data.customerObservations) : null,
        internalObservations: data.internalObservations ? String(data.internalObservations) : null,
        couponCode: data.couponCode ? String(data.couponCode) : null,
        roulettePrize: data.roulettePrize ? String(data.roulettePrize) : null,
        idempotencyKeyHash: data.idempotencyKeyHash ? String(data.idempotencyKeyHash) : null,
        reviewToken: data.reviewToken ? String(data.reviewToken) : null,
        trackingToken: data.trackingToken ? String(data.trackingToken) : null,
        remainingPaymentSlug: data.remainingPaymentSlug ? String(data.remainingPaymentSlug) : null,
        mpPreferenceId: data.mpPreferenceId ? String(data.mpPreferenceId) : null,
        mpPaymentId: data.mpPaymentId ? String(data.mpPaymentId) : null,
        mpCollectorId: data.mpCollectorId ? String(data.mpCollectorId) : null,
        mpPixPaymentId: data.mpPixPaymentId ? String(data.mpPixPaymentId) : null,
        legacyDataSnapshot: data,
        createdAt: asDate(data.createdAt),
        updatedAt: now,
      };
      await tx
        .insert(schema.orders)
        .values(values)
        .onConflictDoUpdate({
          target: schema.orders.id,
          set: { ...values, id: undefined, legacyFirebaseId: undefined },
        });
      await syncOrderRelationalChildren(tx, uuid, orderCode, data, now);
      return;
    }

    case "insumos":
    case "componentes": {
      const classification =
        data.classification === "componente" ||
        data.isManufactured === true ||
        (collectionPath === "componentes" && data.classification !== "insumo")
          ? "componente"
          : "insumo";
      const uuid = isUuid(docId) ? docId : deterministicUuid(`insumos:${docId}`);
      const values = {
        id: uuid,
        legacyFirebaseId: docId,
        code: String(data.code || docId.slice(0, 20)),
        companyId,
        name: String(data.name || "Insumo"),
        classification,
        isManufactured: Boolean(data.isManufactured || classification === "componente"),
        productionMode: data.productionMode === "sob_encomenda" ? "sob_encomenda" : "estoque",
        recipeYield: toCost6Str(Math.max(0.000001, Number(data.recipeYield || 1))),
        unit: normalizeRelationalUnit(data.unit),
        quantity: toCost6Str(Math.max(0, Number(data.quantity || 0))),
        minQuantity: toCost6Str(Math.max(0, Number(data.minQuantity || 0))),
        criticalLimit: toCost6Str(Math.max(0, Number(data.criticalLimit || 0))),
        unitCost: toCost6Str(Math.max(0, Number(data.unitCost || 0))),
        computedRecipeTotalCost: toCost6Str(Math.max(0, Number(data.computedRecipeTotalCost || 0))),
        supplierName: data.supplierName ? String(data.supplierName) : null,
        brand: data.brand ? String(data.brand) : null,
        description: data.description ? String(data.description) : null,
        active: data.active !== false,
        createdAt: asDate(data.createdAt),
        updatedAt: now,
      };
      await tx
        .insert(schema.insumos)
        .values(values)
        .onConflictDoUpdate({
          target: schema.insumos.id,
          set: { ...values, id: undefined, legacyFirebaseId: undefined },
        });
      await saveDocExtraTx(tx, collectionPath, docId, "insumos", uuid, data);
      return;
    }

    case "insumo_movements":
    case "componente_movements": {
      const uuid = isUuid(docId) ? docId : deterministicUuid(`insumo_movements:${docId}`);
      const rawInsId = String(data.insumoId || data.componenteId || "");
      let insumoUuid: string | null = null;
      if (rawInsId) {
        const found = await tx
          .select({ id: schema.insumos.id })
          .from(schema.insumos)
          .where(eq(schema.insumos.legacyFirebaseId, rawInsId))
          .limit(1);
        insumoUuid = found[0]?.id ?? (isUuid(rawInsId) ? rawInsId : null);
      }
      if (!insumoUuid) {
        // Cria insumo placeholder mínimo se movimento vier antes do cadastro
        insumoUuid = deterministicUuid(`insumo_ref:${rawInsId || docId}`);
        await tx
          .insert(schema.insumos)
          .values({
            id: insumoUuid,
            legacyFirebaseId: rawInsId || `ref_${docId}`,
            code: (rawInsId || docId).slice(0, 20),
            companyId,
            name: String(data.insumoName || "Insumo Referenciado"),
            classification: collectionPath === "componente_movements" ? "componente" : "insumo",
          })
          .onConflictDoNothing();
      }
      const orderUuid = data.orderId ? await resolveOrderUuid(tx, String(data.orderId)) : null;
      const type =
        data.type === "entrada" || data.type === "saida" || data.type === "ajuste"
          ? data.type
          : "ajuste";
      const qty = Math.abs(Number(data.quantity || 0));
      const unitCost = Math.max(0, Number(data.unitCostSnapshot || data.unitCost || 0));
      const values = {
        id: uuid,
        legacyFirebaseId: docId,
        legacyCollection: collectionPath,
        companyId,
        insumoId: insumoUuid,
        orderId: orderUuid,
        type,
        movementCategory: String(data.movementCategory || type),
        quantity: toCost6Str(qty),
        previousQuantity: toCost6Str(Math.max(0, Number(data.previousQuantity || 0))),
        newQuantity: toCost6Str(Math.max(0, Number(data.newQuantity || 0))),
        unit: normalizeRelationalUnit(data.unit),
        unitCostSnapshot: toCost6Str(unitCost),
        totalCostSnapshot: toCost6Str(Math.max(0, Number(data.totalCostSnapshot ?? qty * unitCost))),
        origin: data.origin ? String(data.origin) : null,
        description: data.description ? String(data.description) : null,
        reason: data.reason ? String(data.reason) : null,
        idempotencyKey: data.idempotencyKey ? String(data.idempotencyKey) : null,
        actorUserId: String(data.actorUserId || data.userId || "system"),
        occurredAt: asDate(data.occurredAt || data.createdAt),
      };
      await tx
        .insert(schema.stockMovements)
        .values(values)
        .onConflictDoUpdate({
          target: schema.stockMovements.id,
          set: { ...values, id: undefined, legacyFirebaseId: undefined },
        });
      await saveDocExtraTx(tx, collectionPath, docId, "stock_movements", uuid, data);
      return;
    }

    case "suppliers": {
      const uuid = isUuid(docId) ? docId : deterministicUuid(`suppliers:${docId}`);
      const values = {
        id: uuid,
        legacyFirebaseId: docId,
        companyId,
        name: String(data.name || "Fornecedor"),
        contactName: data.contactName ? String(data.contactName) : null,
        phone: data.phone ? String(data.phone) : null,
        email: data.email ? String(data.email) : null,
        cnpj: data.cnpj ? String(data.cnpj) : null,
        address: data.address ? String(data.address) : null,
        notes: data.notes ? String(data.notes) : null,
        active: data.active !== false,
        createdAt: asDate(data.createdAt),
        updatedAt: now,
      };
      await tx
        .insert(schema.suppliers)
        .values(values)
        .onConflictDoUpdate({
          target: schema.suppliers.id,
          set: { ...values, id: undefined, legacyFirebaseId: undefined },
        });
      await saveDocExtraTx(tx, collectionPath, docId, "suppliers", uuid, data);
      return;
    }

    case "purchase_orders": {
      const uuid = isUuid(docId) ? docId : deterministicUuid(`purchase_orders:${docId}`);
      const values = {
        id: uuid,
        legacyFirebaseId: docId,
        code: String(data.code || docId.slice(0, 20)),
        companyId,
        supplierName: String(data.supplierName || "Fornecedor"),
        status: String(data.status || "pendente"),
        totalValue: toMoneyStr(data.totalValue ?? data.total ?? 0),
        notes: data.notes ? String(data.notes) : null,
        receivedAt: data.receivedAt ? asDate(data.receivedAt) : null,
        createdAt: asDate(data.createdAt),
        updatedAt: now,
      };
      await tx
        .insert(schema.purchaseOrders)
        .values(values)
        .onConflictDoUpdate({
          target: schema.purchaseOrders.id,
          set: { ...values, id: undefined, legacyFirebaseId: undefined },
        });
      await saveDocExtraTx(tx, collectionPath, docId, "purchase_orders", uuid, data);
      return;
    }

    case "equipamentos": {
      const uuid = isUuid(docId) ? docId : deterministicUuid(`equipamentos:${docId}`);
      const values = {
        id: uuid,
        legacyFirebaseId: docId,
        code: String(data.code || docId.slice(0, 20)),
        companyId,
        name: String(data.name || "Equipamento"),
        brand: String(data.brand || ""),
        model: String(data.model || ""),
        acquisitionValue: toMoneyStr(data.acquisitionValue ?? 0),
        residualValue: toMoneyStr(data.residualValue ?? 0),
        estimatedUsefulLife: toCost6Str(Math.max(0.000001, Number(data.estimatedUsefulLife || 1))),
        usageUnit: String(data.usageUnit || "minutos"),
        wearRatePerUnit: toCost6Str(Math.max(0, Number(data.wearRatePerUnit || 0))),
        maintenanceRatePerUnit: toCost6Str(Math.max(0, Number(data.maintenanceRatePerUnit || 0))),
        accumulatedUsage: toCost6Str(Math.max(0, Number(data.accumulatedUsage || 0))),
        status: String(data.status || "disponivel"),
        notes: data.notes ? String(data.notes) : null,
        createdAt: asDate(data.createdAt),
        updatedAt: now,
      };
      await tx
        .insert(schema.equipments)
        .values(values)
        .onConflictDoUpdate({
          target: schema.equipments.id,
          set: { ...values, id: undefined, legacyFirebaseId: undefined },
        });
      await saveDocExtraTx(tx, collectionPath, docId, "equipments", uuid, data);
      return;
    }

    case "finance": {
      const uuid = isUuid(docId) ? docId : deterministicUuid(`finance:${docId}`);
      const rawType = String(data.entryType || data.type || "revenue").toLowerCase();
      const entryType =
        rawType === "despesa" || rawType === "saida" || rawType === "expense"
          ? "expense"
          : rawType === "receivable"
            ? "receivable"
            : rawType === "discount"
              ? "discount"
              : rawType === "refund"
                ? "refund"
                : "revenue";
      const rawStatus = String(data.status || "paid").toLowerCase();
      const status =
        rawStatus === "pago" || rawStatus === "paid"
          ? "paid"
          : rawStatus === "partial" || rawStatus === "parcial"
            ? "partial"
            : rawStatus === "cancelled" || rawStatus === "cancelado"
              ? "cancelled"
              : "pending";
      const values = {
        id: uuid,
        legacyFirebaseId: docId,
        companyId,
        entryType,
        category: String(data.category || "Geral"),
        description: String(data.description || "Lançamento"),
        amount: toMoneyStr(data.amount ?? data.value ?? 0),
        status,
        paymentMethod: data.paymentMethod ? String(data.paymentMethod) : null,
        entryDate: String(data.date || data.entryDate || now.toISOString().slice(0, 10)),
        dueDate: data.dueDate ? String(data.dueDate) : null,
        createdAt: asDate(data.createdAt),
        updatedAt: now,
      };
      await tx
        .insert(schema.financeEntries)
        .values(values)
        .onConflictDoUpdate({
          target: schema.financeEntries.id,
          set: { ...values, id: undefined, legacyFirebaseId: undefined },
        });
      await saveDocExtraTx(tx, collectionPath, docId, "finance_entries", uuid, data);
      return;
    }

    case "addons": {
      const uuid = isUuid(docId) ? docId : deterministicUuid(`addons:${docId}`);
      const values = {
        id: uuid,
        legacyFirebaseId: docId,
        companyId,
        name: String(data.name || "Adicional"),
        description: data.description ? String(data.description) : null,
        price: toMoneyStr(data.price ?? 0),
        imageUrl: String(data.imageUrl || ""),
        active: data.active !== false,
        sourceType: data.sourceType === "stock" ? "stock" : "service",
        sourceInsumoLegacyId: data.sourceInsumoId ? String(data.sourceInsumoId) : null,
        sourceCode: data.sourceCode ? String(data.sourceCode) : null,
        unit: data.unit ? String(data.unit) : null,
        chargeMode: data.chargeMode === "per_item" ? "per_item" : "per_unit",
        stock: data.stock !== undefined && data.stock !== null ? Math.trunc(Number(data.stock)) : null,
        createdAt: asDate(data.createdAt),
        updatedAt: now,
      };
      await tx
        .insert(schema.addons)
        .values(values)
        .onConflictDoUpdate({
          target: schema.addons.id,
          set: { ...values, id: undefined, legacyFirebaseId: undefined },
        });
      await saveDocExtraTx(tx, collectionPath, docId, "addons", uuid, data);
      return;
    }

    case "giftLists": {
      const code = String(data.code || docId);
      const uuid = isUuid(docId) ? docId : deterministicUuid(`giftLists:${code}`);
      const values = {
        id: uuid,
        legacyFirebaseId: code,
        code,
        companyId,
        listName: String(data.listName || data.title || "Lista de Presentes"),
        hostName: String(data.hostName || data.ownerName || "Anfitrião"),
        eventType: String(data.eventType || "evento"),
        eventDate: data.eventDate ? String(data.eventDate) : null,
        message: data.message ? String(data.message) : data.description ? String(data.description) : null,
        bannerUrl: data.bannerUrl ? String(data.bannerUrl) : null,
        status: data.active === false ? "archived" : String(data.status || "active"),
        createdAt: asDate(data.createdAt),
        updatedAt: now,
      };
      await tx
        .insert(schema.giftLists)
        .values(values)
        .onConflictDoUpdate({
          target: schema.giftLists.code,
          set: { ...values, id: undefined },
        });

      const persisted = await tx
        .select({ id: schema.giftLists.id })
        .from(schema.giftLists)
        .where(eq(schema.giftLists.code, code))
        .limit(1);
      const giftListUuid = persisted[0]?.id || uuid;

      if (Array.isArray(data.items)) {
        await tx
          .delete(schema.giftListItems)
          .where(eq(schema.giftListItems.giftListId, giftListUuid));
        for (let idx = 0; idx < data.items.length; idx++) {
          const item = data.items[idx] || {};
          await tx.insert(schema.giftListItems).values({
            giftListId: giftListUuid,
            legacyItemId: String(item.id || `item_${idx}`),
            productNameSnapshot: String(item.name || item.productName || "Item"),
            priceSnapshot: toMoneyStr(item.price ?? 0),
            imageUrl: item.image ? String(item.image) : null,
            quantity: Math.max(1, Math.trunc(Number(item.quantity || 1))),
            status: String(item.status || "disponivel"),
            reservedBy: item.reservedBy ? String(item.reservedBy) : null,
            giftedBy: item.giftedBy || item.buyerName ? String(item.giftedBy || item.buyerName) : null,
          });
        }
      }

      await saveDocExtraTx(tx, collectionPath, docId, "gift_lists", giftListUuid, data);
      return;
    }

    case "admin_users": {
      const email = String(data.email || docId).trim().toLowerCase();
      const uuid = isUuid(docId) ? docId : deterministicUuid(`admin_users:${email}`);
      const values = {
        id: uuid,
        legacyFirebaseId: docId,
        authUid: data.authUid ? String(data.authUid) : null,
        name: String(data.name || email),
        email,
        role: String(data.role || "ATENDIMENTO"),
        active: data.active !== false,
        lastLoginAt: data.lastLoginAt ? asDate(data.lastLoginAt) : null,
        createdAt: asDate(data.createdAt),
        updatedAt: now,
      };
      await tx
        .insert(schema.adminUsers)
        .values(values)
        .onConflictDoUpdate({
          target: schema.adminUsers.email,
          set: { ...values, id: undefined },
        });
      await saveDocExtraTx(tx, collectionPath, docId, "admin_users", uuid, data);
      return;
    }

    case "sku_counters": {
      const seq = Math.max(
        0,
        Math.trunc(Number(data.sequence ?? data.lastNumber ?? data.count ?? 0))
      );
      await tx
        .insert(schema.skuCounters)
        .values({
          prefix: docId,
          lastSequence: seq,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: schema.skuCounters.prefix,
          set: {
            lastSequence: seq,
            updatedAt: now,
          },
        });
      return;
    }

    case "settings":
    case "public_settings":
    case "appConfig":
    case "crmSettings": {
      const scopeKey = `${collectionPath}:${docId}`;
      const uuid = deterministicUuid(`inst_settings:${scopeKey}:${companyId}`);
      await tx
        .insert(schema.institutionalSettings)
        .values({
          id: uuid,
          legacyFirebaseId: scopeKey,
          settingScope: scopeKey,
          companyId,
          storeName: String(data.storeName || "Madrinha dos Personalizados"),
          officialPalette: (data.officialPalette || {
            background: "#FAF8F5",
            primary: "#0F2C59",
            accent: "#D4AF37",
            text: "#1B2537",
          }) as Record<string, string>,
          settingsPayload: data,
          createdAt: asDate(data.createdAt),
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [schema.institutionalSettings.settingScope, schema.institutionalSettings.companyId],
          set: {
            settingsPayload: data,
            updatedAt: now,
          },
        });
      return;
    }

    case "personalization_files": {
      const fileId = String(data.fileId || docId);
      const uuid = isUuid(docId) ? docId : deterministicUuid(`pf:${fileId}`);
      const values = {
        id: uuid,
        fileId,
        legacyFirebaseId: docId,
        storageBucket: String(data.storageBucket || "private-personalization"),
        storagePath: String(data.storagePath || `orders/${fileId}.png`),
        contentType: String(data.contentType || "image/png"),
        ext: String(data.ext || "png"),
        sizeBytes: Math.max(0, Math.trunc(Number(data.sizeBytes || 0))),
        preservesAlpha: data.preservesAlpha !== false,
        sessionIdHash: String(data.sessionIdHash || "session"),
        status: data.status === "attached" ? "attached" : "pending",
        createdAt: asDate(data.createdAt),
        updatedAt: now,
        expiresAt: data.expiresAt ? asDate(data.expiresAt) : null,
      };
      await tx
        .insert(schema.personalizationFiles)
        .values(values)
        .onConflictDoUpdate({
          target: schema.personalizationFiles.fileId,
          set: { ...values, id: undefined },
        });
      await saveDocExtraTx(tx, collectionPath, docId, "personalization_files", uuid, data);
      return;
    }

    case "trackable_links": {
      const code = String(data.code || data.slug || docId);
      const uuid = isUuid(docId) ? docId : deterministicUuid(`trackable_links:${code}`);
      const values = {
        id: uuid,
        legacyFirebaseId: docId,
        code,
        companyId,
        name: String(data.name || code),
        destinationUrl: String(data.destinationUrl || "/"),
        channelHint: data.channelHint
          ? String(data.channelHint)
          : data.channel
            ? String(data.channel)
            : null,
        campaign: data.campaign ? String(data.campaign) : null,
        active: data.active !== false,
        totalClicks: Math.max(0, Math.trunc(Number(data.totalClicks || 0))),
        uniqueVisitorsEstimate: Math.max(0, Math.trunc(Number(data.uniqueVisitorsEstimate || 0))),
        lastAccessedAt: data.lastAccessedAt ? asDate(data.lastAccessedAt) : null,
        createdAt: asDate(data.createdAt),
        updatedAt: now,
      };
      await tx
        .insert(schema.trackableLinks)
        .values(values)
        .onConflictDoUpdate({
          target: schema.trackableLinks.code,
          set: { ...values, id: undefined },
        });
      await saveDocExtraTx(tx, collectionPath, docId, "trackable_links", uuid, data);
      return;
    }

    case "audit_logs": {
      const uuid = isUuid(docId) ? docId : deterministicUuid(`audit_logs:${docId}`);
      await tx
        .insert(schema.auditLogs)
        .values({
          id: uuid,
          legacyFirebaseId: docId,
          correlationId: String(data.correlationId || docId),
          companyId,
          actorUid: String(data.actorUid || data.userId || "system"),
          actorEmail: String(data.actorEmail || data.userEmail || "sistema@lapallyra.local"),
          actorName: data.actorName ? String(data.actorName) : null,
          actorRole: String(data.actorRole || "ADMINISTRADOR"),
          module: String(data.module || "system"),
          action: String(data.action || "update"),
          resourceId: String(data.resourceId || data.entityId || docId),
          resourceName: String(data.resourceName || data.entityName || docId),
          oldData: (data.oldData ?? null) as Record<string, unknown> | null,
          newData: (data.newData ?? null) as Record<string, unknown> | null,
          origin: String(data.origin || "api"),
          details: (data.details ?? null) as Record<string, unknown> | null,
          createdAt: asDate(data.createdAt || data.timestamp),
        })
        .onConflictDoNothing();
      return;
    }

    default: {
      // Espelha também nas tabelas relacionais específicas quando aplicável
      await mirrorAuxiliaryCollectionToRelationalTable(tx, collectionPath, docId, companyId, data, now);
      await saveDocExtraTx(tx, collectionPath, docId, collectionPath, docId, data, "doc_store");
      return;
    }
  }
}

async function mirrorAuxiliaryCollectionToRelationalTable(
  tx: AnyDb,
  collectionPath: string,
  docId: string,
  companyId: string,
  data: Record<string, any>,
  now: Date
): Promise<void> {
  await tx.execute(sql`SAVEPOINT aux_mirror`);
  try {
    switch (collectionPath) {
      case "coupons": {
        const code = String(data.code || docId).toUpperCase();
        await tx
          .insert(schema.coupons)
          .values({
            id: isUuid(docId) ? docId : deterministicUuid(`coupons:${code}`),
            legacyFirebaseId: docId,
            companyId,
            name: String(data.name || code),
            code,
            description: data.description ? String(data.description) : null,
            discountType: data.discountType === "fixed" ? "fixed" : "percentage",
            discountValue: toMoneyStr(data.discountValue ?? data.value ?? 0),
            minOrderValue: toMoneyStr(data.minOrderValue ?? 0),
            maxUses: data.maxUses ? Math.trunc(Number(data.maxUses)) : null,
            usesCount: Math.max(0, Math.trunc(Number(data.usesCount ?? data.usedCount ?? 0))),
            status: data.active === false ? "inactive" : String(data.status || "active"),
            createdAt: asDate(data.createdAt),
            updatedAt: now,
          })
          .onConflictDoNothing();
        break;
      }
      case "prizes": {
        await tx
          .insert(schema.prizes)
          .values({
            id: isUuid(docId) ? docId : deterministicUuid(`prizes:${docId}`),
            legacyFirebaseId: docId,
            companyId,
            name: String(data.name || data.label || "Prêmio"),
            description: data.description ? String(data.description) : null,
            weight: Math.max(1, Math.trunc(Number(data.weight ?? data.probability ?? 1))),
            active: data.active !== false,
            createdAt: asDate(data.createdAt),
            updatedAt: now,
          })
          .onConflictDoNothing();
        break;
      }
      case "feedbacks": {
        await tx
          .insert(schema.feedbacks)
          .values({
            id: isUuid(docId) ? docId : deterministicUuid(`feedbacks:${docId}`),
            legacyFirebaseId: docId,
            companyId,
            customerName: String(data.customerName || data.name || "Cliente"),
            text: String(data.text || data.comment || ""),
            stars: Math.min(5, Math.max(1, Math.trunc(Number(data.stars || 5)))),
            status: String(data.status || "approved"),
            createdAt: asDate(data.createdAt),
            updatedAt: now,
          })
          .onConflictDoNothing();
        break;
      }
      case "suggestions": {
        await tx
          .insert(schema.suggestions)
          .values({
            id: isUuid(docId) ? docId : deterministicUuid(`suggestions:${docId}`),
            legacyFirebaseId: docId,
            companyId,
            message: String(data.message || data.text || ""),
            read: Boolean(data.read),
            createdAt: asDate(data.createdAt),
          })
          .onConflictDoNothing();
        break;
      }
      case "product_categories": {
        const name = String(data.name || docId);
        await tx
          .insert(schema.productCategories)
          .values({
            id: isUuid(docId) ? docId : deterministicUuid(`prod_cat:${docId}`),
            legacyFirebaseId: docId,
            companyId,
            name,
            normalizedName: name.trim().toLowerCase(),
            active: data.active !== false,
            displayOrder: Math.trunc(Number(data.displayOrder || data.order || 0)),
            createdAt: asDate(data.createdAt),
            updatedAt: now,
          })
          .onConflictDoNothing();
        break;
      }
      case "campaigns":
      case "product_campaigns": {
        await tx
          .insert(schema.campaigns)
          .values({
            id: isUuid(docId) ? docId : deterministicUuid(`campaigns:${docId}`),
            legacyFirebaseId: docId,
            companyId,
            title: String(data.title || data.name || "Campanha"),
            subtitle: data.subtitle ? String(data.subtitle) : null,
            campaignType: String(data.campaignType || collectionPath),
            imageUrl: data.imageUrl ? String(data.imageUrl) : null,
            mobileImageUrl: data.mobileImageUrl ? String(data.mobileImageUrl) : null,
            linkUrl: data.linkUrl ? String(data.linkUrl) : null,
            active: data.active !== false,
            displayOrder: Math.trunc(Number(data.displayOrder || 0)),
            createdAt: asDate(data.createdAt),
            updatedAt: now,
          })
          .onConflictDoNothing();
        break;
      }
      case "promotional_campaigns": {
        await tx
          .insert(schema.promotionalCampaigns)
          .values({
            id: isUuid(docId) ? docId : deterministicUuid(`promo_camp:${docId}`),
            legacyFirebaseId: docId,
            companyId,
            name: String(data.name || data.title || "Campanha Promocional"),
            slug: String(data.slug || docId),
            description: data.description ? String(data.description) : null,
            bannerUrl: data.bannerUrl ? String(data.bannerUrl) : null,
            bannerMobileUrl: data.bannerMobileUrl ? String(data.bannerMobileUrl) : null,
            active: data.active !== false,
            startsAt: data.startsAt ? asDate(data.startsAt) : null,
            endsAt: data.endsAt ? asDate(data.endsAt) : null,
            createdAt: asDate(data.createdAt),
            updatedAt: now,
          })
          .onConflictDoNothing();
        break;
      }
      case "datas_comemorativas": {
        await tx
          .insert(schema.commemorativeDates)
          .values({
            id: isUuid(docId) ? docId : deterministicUuid(`comm_date:${docId}`),
            legacyFirebaseId: docId,
            companyId,
            name: String(data.name || data.title || "Data Comemorativa"),
            dateMonthDay: String(data.date || data.dateMonthDay || "01-01"),
            bannerUrl: data.bannerUrl ? String(data.bannerUrl) : null,
            active: data.active !== false,
            createdAt: asDate(data.createdAt),
            updatedAt: now,
          })
          .onConflictDoNothing();
        break;
      }
      default:
        break;
    }
    await tx.execute(sql`RELEASE SAVEPOINT aux_mirror`);
  } catch {
    await tx.execute(sql`ROLLBACK TO SAVEPOINT aux_mirror`);
    // O registro principal lossless permanece garantido em legacy_firebase_mappings
  }
}

async function deleteCollectionDocTx(
  tx: AnyDb,
  collectionPath: string,
  docId: string
): Promise<void> {
  switch (collectionPath) {
    case "products":
      await tx.delete(schema.products).where(eq(schema.products.legacyFirebaseId, docId));
      return;
    case "customers":
      await tx.delete(schema.customers).where(eq(schema.customers.legacyFirebaseId, docId));
      return;
    case "orders":
      await tx.delete(schema.orders).where(eq(schema.orders.legacyFirebaseId, docId));
      return;
    case "insumos":
    case "componentes":
      await tx.delete(schema.insumos).where(eq(schema.insumos.legacyFirebaseId, docId));
      await deleteDocExtraTx(tx, collectionPath, docId);
      return;
    case "insumo_movements":
    case "componente_movements":
      await tx.delete(schema.stockMovements).where(eq(schema.stockMovements.legacyFirebaseId, docId));
      await deleteDocExtraTx(tx, collectionPath, docId);
      return;
    case "suppliers":
      await tx.delete(schema.suppliers).where(eq(schema.suppliers.legacyFirebaseId, docId));
      await deleteDocExtraTx(tx, collectionPath, docId);
      return;
    case "purchase_orders":
      await tx.delete(schema.purchaseOrders).where(eq(schema.purchaseOrders.legacyFirebaseId, docId));
      await deleteDocExtraTx(tx, collectionPath, docId);
      return;
    case "equipamentos":
      await tx.delete(schema.equipments).where(eq(schema.equipments.legacyFirebaseId, docId));
      await deleteDocExtraTx(tx, collectionPath, docId);
      return;
    case "finance":
      await tx.delete(schema.financeEntries).where(eq(schema.financeEntries.legacyFirebaseId, docId));
      await deleteDocExtraTx(tx, collectionPath, docId);
      return;
    case "addons":
      await tx.delete(schema.addons).where(eq(schema.addons.legacyFirebaseId, docId));
      await deleteDocExtraTx(tx, collectionPath, docId);
      return;
    case "giftLists":
      await tx.delete(schema.giftLists).where(eq(schema.giftLists.code, docId));
      await deleteDocExtraTx(tx, collectionPath, docId);
      return;
    case "admin_users":
      await tx.delete(schema.adminUsers).where(eq(schema.adminUsers.email, docId.toLowerCase()));
      await tx.delete(schema.adminUsers).where(eq(schema.adminUsers.legacyFirebaseId, docId));
      await deleteDocExtraTx(tx, collectionPath, docId);
      return;
    case "personalization_files":
      await tx.delete(schema.personalizationFiles).where(eq(schema.personalizationFiles.fileId, docId));
      await deleteDocExtraTx(tx, collectionPath, docId);
      return;
    case "trackable_links":
      await tx.delete(schema.trackableLinks).where(eq(schema.trackableLinks.code, docId));
      await deleteDocExtraTx(tx, collectionPath, docId);
      return;
    case "settings":
    case "public_settings":
    case "appConfig":
    case "crmSettings":
      await tx
        .delete(schema.institutionalSettings)
        .where(eq(schema.institutionalSettings.settingScope, `${collectionPath}:${docId}`));
      return;
    default:
      await deleteDocExtraTx(tx, collectionPath, docId, "doc_store");
      return;
  }
}

async function readSingleDocTx(
  tx: AnyDb,
  collectionPath: string,
  docId: string
): Promise<Record<string, any> | null> {
  const all = await readAllCollectionDocsTx(tx, collectionPath);
  const found = all.find((item) => item.id === docId || item.data?.postgresId === docId);
  return found ? found.data : null;
}

/**
 * Cria o adaptador relacional PostgreSQL que permite a todos os controladores,
 * serviços e endpoints da LA PALLYRA operar 100% sobre as 88 tabelas PostgreSQL
 * quando `DATA_SOURCE_MODE=postgres`, com transações atômicas, fuso America/Sao_Paulo
 * e publicação automática de eventos em tempo real.
 */
export function createPostgresRelationalStore(db: PostgresDatabase): RelationalDbAdapter {
  const activeTxStorage = new AsyncLocalStorage<AnyDb>();

  const runWithBackendContext = async <T>(fn: (tx: AnyDb) => Promise<T>): Promise<T> => {
    const activeTx = activeTxStorage.getStore();
    if (activeTx) {
      return fn(activeTx);
    }
    return (db as AnyDb).transaction(async (tx: AnyDb) => {
      await tx.execute(sql`SET LOCAL TIME ZONE 'America/Sao_Paulo'`);
      await tx.execute(sql`SET LOCAL app.backend_service = 'true'`);
      return activeTxStorage.run(tx, () => fn(tx));
    });
  };

  const makeDocRef = (collectionPath: string, docId: string): DocRefLike => {
    const ref: DocRefLike = {
      id: docId,
      path: `${collectionPath}/${docId}`,
      collection(subName: string): CollectionRefLike {
        return makeCollectionRef(`${collectionPath}/${docId}/${subName}`);
      },
      async get(): Promise<DocSnapLike> {
        const data = await runWithBackendContext((tx) =>
          readSingleDocTx(tx, collectionPath, docId)
        );
        return {
          id: docId,
          exists: data !== null,
          ref,
          data: () => (data ? deepClone(data) : undefined),
        };
      },
      async create(data: Record<string, any>): Promise<void> {
        await runWithBackendContext(async (tx) => {
          const existing = await readSingleDocTx(tx, collectionPath, docId);
          if (existing !== null) {
            const err: any = new Error(`Document already exists: ${collectionPath}/${docId}`);
            err.code = 6;
            throw err;
          }
          const next = applyMergeOrUpdate(null, data, "replace");
          await writeCollectionDocTx(tx, collectionPath, docId, next);
        });
        publishRealtimeDomainEvent({
          collection: collectionPath.split("/")[0],
          action: "create",
          docId,
          subcollection: collectionPath.includes("/") ? collectionPath : null,
        });
      },
      async set(data: Record<string, any>, options?: { merge?: boolean }): Promise<void> {
        await runWithBackendContext(async (tx) => {
          const existing = options?.merge
            ? await readSingleDocTx(tx, collectionPath, docId)
            : null;
          const next = applyMergeOrUpdate(
            existing,
            data,
            options?.merge ? "merge" : "replace"
          );
          await writeCollectionDocTx(tx, collectionPath, docId, next);
        });
        publishRealtimeDomainEvent({
          collection: collectionPath.split("/")[0],
          action: "update",
          docId,
          subcollection: collectionPath.includes("/") ? collectionPath : null,
        });
      },
      async update(data: Record<string, any>): Promise<void> {
        await runWithBackendContext(async (tx) => {
          const existing = await readSingleDocTx(tx, collectionPath, docId);
          if (!existing) {
            throw new Error(`Documento não encontrado para atualização: ${collectionPath}/${docId}`);
          }
          const next = applyMergeOrUpdate(existing, data, "update");
          await writeCollectionDocTx(tx, collectionPath, docId, next);
        });
        publishRealtimeDomainEvent({
          collection: collectionPath.split("/")[0],
          action: "update",
          docId,
          subcollection: collectionPath.includes("/") ? collectionPath : null,
        });
      },
      async delete(): Promise<void> {
        await runWithBackendContext((tx) => deleteCollectionDocTx(tx, collectionPath, docId));
        publishRealtimeDomainEvent({
          collection: collectionPath.split("/")[0],
          action: "delete",
          docId,
          subcollection: collectionPath.includes("/") ? collectionPath : null,
        });
      },
    };
    return ref;
  };

  const makeQueryRef = (
    collectionPath: string,
    filters: WhereFilter[],
    orders: OrderSpec[],
    limitCount: number | null,
    startAfterCursor: unknown[] | null = null
  ): QueryRefLike => ({
    where(field: string, op: string, value: unknown): QueryRefLike {
      return makeQueryRef(
        collectionPath,
        [...filters, { field, op, value }],
        orders,
        limitCount,
        startAfterCursor
      );
    },
    orderBy(field: string, direction: "asc" | "desc" = "asc"): QueryRefLike {
      return makeQueryRef(
        collectionPath,
        filters,
        [...orders, { field, direction }],
        limitCount,
        startAfterCursor
      );
    },
    startAfter(...args: unknown[]): QueryRefLike {
      return makeQueryRef(collectionPath, filters, orders, limitCount, args);
    },
    limit(n: number): QueryRefLike {
      return makeQueryRef(collectionPath, filters, orders, n, startAfterCursor);
    },
    async get(): Promise<QuerySnapLike> {
      const all = await runWithBackendContext((tx) =>
        readAllCollectionDocsTx(tx, collectionPath)
      );
      let filtered = all.filter((entry) =>
        filters.every((f) => matchesFilter(entry.data, entry.id, f))
      );
      filtered = sortDocs(filtered, orders);
      if (startAfterCursor && startAfterCursor.length > 0) {
        const first = startAfterCursor[0] as any;
        if (first && typeof first === "object" && typeof first.id === "string" && typeof first.data === "function") {
          const idx = filtered.findIndex((e) => e.id === first.id);
          if (idx >= 0) {
            filtered = filtered.slice(idx + 1);
          } else if (orders.length > 0) {
            const cursorData = first.data() || {};
            filtered = filtered.filter((entry) => {
              for (const o of orders) {
                const av = o.field === "__name__" ? entry.id : getNestedValue(entry.data, o.field);
                const bv = o.field === "__name__" ? first.id : getNestedValue(cursorData, o.field);
                const ac = normalizeComparable(av);
                const bc = normalizeComparable(bv);
                if (ac === bc) continue;
                if (ac === null) return o.direction === "desc";
                if (bc === null) return o.direction === "asc";
                const cmp = ac < bc ? -1 : 1;
                return o.direction === "asc" ? cmp > 0 : cmp < 0;
              }
              return false;
            });
          }
        } else if (orders.length > 0) {
          filtered = filtered.filter((entry) => {
            for (let i = 0; i < Math.min(orders.length, startAfterCursor.length); i++) {
              const o = orders[i];
              const av = o.field === "__name__" ? entry.id : getNestedValue(entry.data, o.field);
              const ac = normalizeComparable(av);
              const bc = normalizeComparable(startAfterCursor[i]);
              if (ac === bc) continue;
              if (ac === null) return o.direction === "desc";
              if (bc === null) return o.direction === "asc";
              const cmp = ac < bc ? -1 : 1;
              return o.direction === "asc" ? cmp > 0 : cmp < 0;
            }
            return false;
          });
        }
      }
      if (limitCount !== null && limitCount >= 0) {
        filtered = filtered.slice(0, limitCount);
      }
      const docs: DocSnapLike[] = filtered.map((entry) => {
        const ref = makeDocRef(collectionPath, entry.id);
        return {
          id: entry.id,
          exists: true,
          ref,
          data: () => deepClone(entry.data),
        };
      });
      return {
        docs,
        empty: docs.length === 0,
        size: docs.length,
        forEach(cb) {
          docs.forEach(cb);
        },
      };
    },
  });

  const makeCollectionRef = (collectionPath: string): CollectionRefLike => {
    const baseQuery = makeQueryRef(collectionPath, [], [], null, null);
    return {
      ...baseQuery,
      id: collectionPath.split("/").pop() || collectionPath,
      path: collectionPath,
      doc(id?: string): DocRefLike {
        const resolvedId = id && id.trim() ? id.trim() : crypto.randomBytes(10).toString("hex");
        return makeDocRef(collectionPath, resolvedId);
      },
      async add(data: Record<string, any>): Promise<DocRefLike> {
        const generatedId = crypto.randomBytes(10).toString("hex");
        const ref = makeDocRef(collectionPath, generatedId);
        await ref.set(data);
        return ref;
      },
    };
  };

  function parseRefPath(ref: DocRefLike): { collectionPath: string; docId: string } {
    const idx = ref.path.lastIndexOf("/");
    return {
      collectionPath: ref.path.slice(0, idx),
      docId: ref.path.slice(idx + 1),
    };
  }

  return {
    mode: "postgres",
    collection: makeCollectionRef,
    batch(): BatchLike {
      const ops: Array<
        | { kind: "set"; ref: DocRefLike; data: Record<string, any>; merge: boolean }
        | { kind: "update"; ref: DocRefLike; data: Record<string, any> }
        | { kind: "delete"; ref: DocRefLike }
      > = [];

      const batchObj: BatchLike = {
        set(ref, data, options) {
          ops.push({ kind: "set", ref, data, merge: Boolean(options?.merge) });
          return batchObj;
        },
        update(ref, data) {
          ops.push({ kind: "update", ref, data });
          return batchObj;
        },
        delete(ref) {
          ops.push({ kind: "delete", ref });
          return batchObj;
        },
        async commit() {
          const touchedCollections = new Set<string>();
          await runWithBackendContext(async (tx) => {
            for (const op of ops) {
              const { collectionPath, docId } = parseRefPath(op.ref);
              touchedCollections.add(collectionPath.split("/")[0]);
              if (op.kind === "delete") {
                await deleteCollectionDocTx(tx, collectionPath, docId);
              } else if (op.kind === "set") {
                const existing = op.merge
                  ? await readSingleDocTx(tx, collectionPath, docId)
                  : null;
                const next = applyMergeOrUpdate(
                  existing,
                  op.data,
                  op.merge ? "merge" : "replace"
                );
                await writeCollectionDocTx(tx, collectionPath, docId, next);
              } else {
                const existing = await readSingleDocTx(tx, collectionPath, docId);
                if (!existing) {
                  throw new Error(`Documento não encontrado em batch.update: ${op.ref.path}`);
                }
                const next = applyMergeOrUpdate(existing, op.data, "update");
                await writeCollectionDocTx(tx, collectionPath, docId, next);
              }
            }
          });
          for (const col of touchedCollections) {
            publishRealtimeDomainEvent({ collection: col, action: "batch" });
          }
        },
      };
      return batchObj;
    },

    async runTransaction<T>(fn: (tx: TransactionLike) => Promise<T>): Promise<T> {
      const touchedCollections = new Set<string>();
      const result = await runWithBackendContext(async (pgTx) => {
        const queuedOps: Array<
          | { kind: "set"; ref: DocRefLike; data: Record<string, any>; merge: boolean }
          | { kind: "update"; ref: DocRefLike; data: Record<string, any> }
          | { kind: "delete"; ref: DocRefLike }
        > = [];

        const txProxy: TransactionLike = {
          async get(target: any) {
            if (typeof target.path === "string" && typeof target.set === "function") {
              const { collectionPath, docId } = parseRefPath(target);
              const data = await readSingleDocTx(pgTx, collectionPath, docId);
              return {
                id: docId,
                exists: data !== null,
                ref: target,
                data: () => (data ? deepClone(data) : undefined),
              };
            }
            return target.get();
          },
          async getAll(...refs: DocRefLike[]) {
            const snaps: DocSnapLike[] = [];
            for (const target of refs) {
              const { collectionPath, docId } = parseRefPath(target);
              const data = await readSingleDocTx(pgTx, collectionPath, docId);
              snaps.push({
                id: docId,
                exists: data !== null,
                ref: target,
                data: () => (data ? deepClone(data) : undefined),
              });
            }
            return snaps;
          },
          set(ref, data, options) {
            queuedOps.push({ kind: "set", ref, data, merge: Boolean(options?.merge) });
            return txProxy;
          },
          update(ref, data) {
            queuedOps.push({ kind: "update", ref, data });
            return txProxy;
          },
          delete(ref) {
            queuedOps.push({ kind: "delete", ref });
            return txProxy;
          },
        };

        const out = await fn(txProxy);

        for (const op of queuedOps) {
          const { collectionPath, docId } = parseRefPath(op.ref);
          touchedCollections.add(collectionPath.split("/")[0]);
          if (op.kind === "delete") {
            await deleteCollectionDocTx(pgTx, collectionPath, docId);
          } else if (op.kind === "set") {
            const existing = op.merge
              ? await readSingleDocTx(pgTx, collectionPath, docId)
              : null;
            const next = applyMergeOrUpdate(
              existing,
              op.data,
              op.merge ? "merge" : "replace"
            );
            await writeCollectionDocTx(pgTx, collectionPath, docId, next);
          } else {
            const existing = await readSingleDocTx(pgTx, collectionPath, docId);
            if (!existing) {
              throw new Error(`Documento não encontrado em tx.update: ${op.ref.path}`);
            }
            const next = applyMergeOrUpdate(existing, op.data, "update");
            await writeCollectionDocTx(pgTx, collectionPath, docId, next);
          }
        }

        return out;
      });

      for (const col of touchedCollections) {
        publishRealtimeDomainEvent({ collection: col, action: "batch" });
      }
      return result;
    },
  };
}
