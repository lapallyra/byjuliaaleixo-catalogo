import {
  createAdminRecord,
  deleteAdminRecord,
  executeAdminBatch,
  fetchAdminCollection,
  fetchAdminDoc,
  fetchAdminSubcollection,
  subscribeAdminCollection,
  updateAdminRecord,
  type AdminBatchOperation,
  type DomainQueryFilter,
} from "@lapallyra/api-client";
import { getAdminBearerToken } from "../utils/adminAuthHeader";

// ============================================================================
// TIMESTAMP & FIELD SENTINELS (BACKEND-AGNOSTIC, ZERO FIRESTORE SDK)
// ============================================================================

export class Timestamp {
  seconds: number;
  nanoseconds: number;

  constructor(seconds: number, nanoseconds = 0) {
    this.seconds = Math.floor(seconds);
    this.nanoseconds = Math.floor(nanoseconds);
  }

  toDate(): Date {
    return new Date(this.seconds * 1000 + Math.floor(this.nanoseconds / 1_000_000));
  }

  toMillis(): number {
    return this.seconds * 1000 + Math.floor(this.nanoseconds / 1_000_000);
  }

  toISOString(): string {
    return this.toDate().toISOString();
  }

  toJSON(): string {
    return this.toDate().toISOString();
  }

  static now(): Timestamp {
    return Timestamp.fromDate(new Date());
  }

  static fromDate(date: Date): Timestamp {
    const ms = date.getTime();
    const secs = Math.floor(ms / 1000);
    const nanos = (ms - secs * 1000) * 1_000_000;
    return new Timestamp(secs, nanos);
  }

  static fromMillis(ms: number): Timestamp {
    return Timestamp.fromDate(new Date(ms));
  }
}

interface ServerTimestampSentinel {
  readonly __sentinel: "serverTimestamp";
}
interface DeleteFieldSentinel {
  readonly __sentinel: "deleteField";
}
interface IncrementSentinel {
  readonly __sentinel: "increment";
  readonly operand: number;
}
interface ArrayUnionSentinel {
  readonly __sentinel: "arrayUnion";
  readonly elements: unknown[];
}

export function serverTimestamp(): ServerTimestampSentinel {
  return { __sentinel: "serverTimestamp" };
}

export function deleteField(): DeleteFieldSentinel {
  return { __sentinel: "deleteField" };
}

export function increment(n: number): IncrementSentinel {
  return { __sentinel: "increment", operand: Number(n) || 0 };
}

export function arrayUnion(...elements: unknown[]): ArrayUnionSentinel {
  return { __sentinel: "arrayUnion", elements };
}

// ============================================================================
// REFERENCES & QUERY CONSTRAINTS
// ============================================================================

export interface DomainCollectionRef {
  readonly kind: "collection";
  readonly collectionName: string;
  readonly parentDocId?: string;
  readonly subcollectionName?: string;
  readonly path: string;
}

export interface DomainDocRef {
  readonly kind: "doc";
  readonly collectionName: string;
  readonly id: string;
  readonly parentDocId?: string;
  readonly subcollectionName?: string;
  readonly path: string;
}

export type QueryConstraint =
  | { kind: "where"; field: string; op: DomainQueryFilter["op"]; value: unknown }
  | { kind: "orderBy"; field: string; direction: "asc" | "desc" }
  | { kind: "limit"; count: number }
  | { kind: "and"; constraints: QueryConstraint[] }
  | { kind: "or"; constraints: QueryConstraint[] };

export interface DomainQueryRef {
  readonly kind: "query";
  readonly target: DomainCollectionRef;
  readonly constraints: QueryConstraint[];
}

export interface DomainDocSnap<T = Record<string, any>> {
  readonly id: string;
  readonly ref: DomainDocRef;
  exists(): boolean;
  data(): T | undefined;
}

export interface DomainQuerySnap<T = Record<string, any>> {
  readonly docs: Array<DomainDocSnap<T> & { data(): T }>;
  readonly empty: boolean;
  readonly size: number;
  forEach(callback: (doc: DomainDocSnap<T> & { data(): T }) => void): void;
}

function generateClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/-/g, "").slice(0, 20);
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function parseSegments(segments: string[]): string[] {
  return segments
    .flatMap((s) => String(s || "").split("/"))
    .map((s) => s.trim())
    .filter(Boolean);
}

export function collection(_dbOrRef: unknown, ...pathSegments: string[]): DomainCollectionRef {
  const prefix =
    _dbOrRef && typeof _dbOrRef === "object" && "path" in (_dbOrRef as any)
      ? [String((_dbOrRef as any).path)]
      : [];
  const segs = parseSegments([...prefix, ...pathSegments]);
  if (segs.length >= 3) {
    return {
      kind: "collection",
      collectionName: segs[0],
      parentDocId: segs[1],
      subcollectionName: segs[2],
      path: `${segs[0]}/${segs[1]}/${segs[2]}`,
    };
  }
  const name = segs[0] || "";
  return {
    kind: "collection",
    collectionName: name,
    path: name,
  };
}

export function doc(_dbOrColRef: unknown, ...pathSegments: string[]): DomainDocRef {
  if (
    _dbOrColRef &&
    typeof _dbOrColRef === "object" &&
    (_dbOrColRef as any).kind === "collection"
  ) {
    const colRef = _dbOrColRef as DomainCollectionRef;
    const segs = parseSegments(pathSegments);
    const id = segs[0] || generateClientId();
    return {
      kind: "doc",
      collectionName: colRef.collectionName,
      parentDocId: colRef.parentDocId,
      subcollectionName: colRef.subcollectionName,
      id,
      path: `${colRef.path}/${id}`,
    };
  }

  const segs = parseSegments(pathSegments);
  if (segs.length === 1) {
    const id = generateClientId();
    return {
      kind: "doc",
      collectionName: segs[0],
      id,
      path: `${segs[0]}/${id}`,
    };
  }
  if (segs.length >= 4) {
    return {
      kind: "doc",
      collectionName: segs[0],
      parentDocId: segs[1],
      subcollectionName: segs[2],
      id: segs[3],
      path: `${segs[0]}/${segs[1]}/${segs[2]}/${segs[3]}`,
    };
  }
  return {
    kind: "doc",
    collectionName: segs[0] || "",
    id: segs[1] || generateClientId(),
    path: `${segs[0] || ""}/${segs[1] || ""}`,
  };
}

export function where(
  field: string,
  op: DomainQueryFilter["op"],
  value: unknown
): QueryConstraint {
  return { kind: "where", field, op, value };
}

export function orderBy(field: string, direction: "asc" | "desc" = "asc"): QueryConstraint {
  return { kind: "orderBy", field, direction };
}

export function limit(count: number): QueryConstraint {
  return { kind: "limit", count };
}

export function and(...constraints: QueryConstraint[]): QueryConstraint {
  return { kind: "and", constraints };
}

export function or(...constraints: QueryConstraint[]): QueryConstraint {
  return { kind: "or", constraints };
}

export function query(
  target: DomainCollectionRef | DomainQueryRef,
  ...constraints: QueryConstraint[]
): DomainQueryRef {
  if (target.kind === "query") {
    return {
      kind: "query",
      target: target.target,
      constraints: [...target.constraints, ...constraints],
    };
  }
  return {
    kind: "query",
    target,
    constraints,
  };
}

// ============================================================================
// CLIENT-SIDE FILTER / SORT / SENTINEL RESOLUTION HELPERS
// ============================================================================

function getNestedValue(obj: Record<string, any>, fieldPath: string): unknown {
  if (!obj) return undefined;
  if (fieldPath in obj) return obj[fieldPath];
  const parts = fieldPath.split(".");
  let curr: any = obj;
  for (const part of parts) {
    if (curr === null || curr === undefined) return undefined;
    curr = curr[part];
  }
  return curr;
}

function normalizeComparable(v: unknown): any {
  if (v instanceof Timestamp) return v.toMillis();
  if (v instanceof Date) return v.getTime();
  if (typeof v === "object" && v !== null && typeof (v as any).toMillis === "function") {
    return (v as any).toMillis();
  }
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) {
    const parsed = Date.parse(v);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return v;
}

function matchesConstraint(docObj: Record<string, any>, c: QueryConstraint): boolean {
  if (c.kind === "and") {
    return c.constraints.every((sub) => matchesConstraint(docObj, sub));
  }
  if (c.kind === "or") {
    return c.constraints.some((sub) => matchesConstraint(docObj, sub));
  }
  if (c.kind !== "where") return true;

  const actual = getNestedValue(docObj, c.field);
  const target = c.value;
  const a = normalizeComparable(actual);
  const b = normalizeComparable(target);

  switch (c.op) {
    case "==":
      return a === b || actual === target;
    case "!=":
      return a !== b && actual !== target;
    case "<":
      return a !== undefined && b !== undefined && a < b;
    case "<=":
      return a !== undefined && b !== undefined && a <= b;
    case ">":
      return a !== undefined && b !== undefined && a > b;
    case ">=":
      return a !== undefined && b !== undefined && a >= b;
    case "in":
      return Array.isArray(target) && target.some((item) => normalizeComparable(item) === a || item === actual);
    case "array-contains":
      return Array.isArray(actual) && actual.includes(target);
    default:
      return true;
  }
}

function hasCompoundConstraints(constraints: QueryConstraint[]): boolean {
  return constraints.some((c) => c.kind === "and" || c.kind === "or");
}

function extractQueryParams(constraints: QueryConstraint[]): {
  serverFilters: DomainQueryFilter[];
  orderField?: string;
  orderDir?: "asc" | "desc";
  limitCount?: number;
  clientConstraints: QueryConstraint[];
} {
  const compound = hasCompoundConstraints(constraints);
  const serverFilters: DomainQueryFilter[] = [];
  let orderField: string | undefined;
  let orderDir: "asc" | "desc" | undefined;
  let limitCount: number | undefined;

  for (const c of constraints) {
    if (c.kind === "where" && !compound) {
      serverFilters.push({ field: c.field, op: c.op, value: c.value });
    } else if (c.kind === "orderBy" && !orderField) {
      orderField = c.field;
      orderDir = c.direction;
    } else if (c.kind === "limit") {
      limitCount = c.count;
    }
  }

  return {
    serverFilters,
    orderField,
    orderDir,
    limitCount,
    clientConstraints: compound ? constraints : [],
  };
}

function applyClientPostProcessing<T extends Record<string, any>>(
  items: T[],
  constraints: QueryConstraint[]
): T[] {
  let result = items;
  if (hasCompoundConstraints(constraints)) {
    result = result.filter((item) => constraints.every((c) => matchesConstraint(item, c)));
  }
  const orders = constraints.filter(
    (c): c is { kind: "orderBy"; field: string; direction: "asc" | "desc" } => c.kind === "orderBy"
  );
  if (orders.length > 0) {
    result = [...result].sort((a, b) => {
      for (const ord of orders) {
        const va = normalizeComparable(getNestedValue(a, ord.field));
        const vb = normalizeComparable(getNestedValue(b, ord.field));
        if (va === vb) continue;
        if (va === undefined || va === null) return ord.direction === "asc" ? 1 : -1;
        if (vb === undefined || vb === null) return ord.direction === "asc" ? -1 : 1;
        const cmp = va < vb ? -1 : 1;
        return ord.direction === "asc" ? cmp : -cmp;
      }
      return 0;
    });
  }
  const lim = constraints.find((c): c is { kind: "limit"; count: number } => c.kind === "limit");
  if (lim && lim.count > 0 && result.length > lim.count) {
    result = result.slice(0, lim.count);
  }
  return result;
}

function containsIncrementOrArrayUnion(val: unknown): boolean {
  if (!val || typeof val !== "object") return false;
  if ((val as any).__sentinel === "increment" || (val as any).__sentinel === "arrayUnion") {
    return true;
  }
  if (Array.isArray(val)) return val.some(containsIncrementOrArrayUnion);
  return Object.values(val as Record<string, unknown>).some(containsIncrementOrArrayUnion);
}

function resolveSentinels(
  value: unknown,
  existingParent?: Record<string, any>,
  currentKey?: string
): unknown {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (value instanceof Timestamp) return value.toISOString();
  if (value instanceof Date) return value.toISOString();

  if (typeof value === "object" && "__sentinel" in (value as Record<string, unknown>)) {
    const sentinel = value as
      | ServerTimestampSentinel
      | DeleteFieldSentinel
      | IncrementSentinel
      | ArrayUnionSentinel;
    if (sentinel.__sentinel === "serverTimestamp") {
      return new Date().toISOString();
    }
    if (sentinel.__sentinel === "deleteField") {
      return null;
    }
    if (sentinel.__sentinel === "increment") {
      const prev =
        existingParent && currentKey ? Number(existingParent[currentKey] ?? 0) || 0 : 0;
      return prev + sentinel.operand;
    }
    if (sentinel.__sentinel === "arrayUnion") {
      const prev =
        existingParent && currentKey && Array.isArray(existingParent[currentKey])
          ? [...existingParent[currentKey]]
          : [];
      for (const el of sentinel.elements) {
        if (!prev.includes(el)) prev.push(el);
      }
      return prev;
    }
  }

  if (Array.isArray(value)) {
    return value
      .map((item) => resolveSentinels(item))
      .filter((item) => item !== undefined);
  }

  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const prevChild =
        existingParent && typeof existingParent[k] === "object" ? existingParent[k] : existingParent;
      const resolved = resolveSentinels(v, existingParent, k);
      if (resolved !== undefined) {
        out[k] = resolved;
      }
      void prevChild;
    }
    return out;
  }

  return value;
}

function expandDotPaths(
  input: Record<string, unknown>,
  existing?: Record<string, any>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, rawVal] of Object.entries(input)) {
    if (!key.includes(".")) {
      out[key] = resolveSentinels(rawVal, existing, key);
      continue;
    }
    const parts = key.split(".");
    const rootKey = parts[0];
    const baseRoot =
      typeof out[rootKey] === "object" && out[rootKey] !== null
        ? { ...(out[rootKey] as Record<string, any>) }
        : typeof existing?.[rootKey] === "object" && existing[rootKey] !== null
          ? { ...existing[rootKey] }
          : {};
    let cursor: Record<string, any> = baseRoot;
    let existingCursor: Record<string, any> | undefined = existing?.[rootKey];
    for (let i = 1; i < parts.length - 1; i++) {
      const p = parts[i];
      cursor[p] =
        typeof cursor[p] === "object" && cursor[p] !== null ? { ...cursor[p] } : {};
      cursor = cursor[p];
      existingCursor =
        existingCursor && typeof existingCursor[p] === "object" ? existingCursor[p] : undefined;
    }
    const leaf = parts[parts.length - 1];
    cursor[leaf] = resolveSentinels(rawVal, existingCursor, leaf);
    out[rootKey] = baseRoot;
  }
  return out;
}

function buildQuerySnap<T extends Record<string, any>>(
  colRef: DomainCollectionRef,
  items: T[]
): DomainQuerySnap<T> {
  const docs = items.map((item) => {
    const id = String(item.id || "");
    const { id: _ignored, ...rest } = item;
    const ref: DomainDocRef = {
      kind: "doc",
      collectionName: colRef.collectionName,
      parentDocId: colRef.parentDocId,
      subcollectionName: colRef.subcollectionName,
      id,
      path: `${colRef.path}/${id}`,
    };
    return {
      id,
      ref,
      exists: () => true,
      data: () => ({ ...rest } as unknown as T),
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
}

// ============================================================================
// CRUD, SUBSCRIPTIONS, BATCHES & TRANSACTIONS (ALL VIA BACKEND API)
// ============================================================================

export async function getDocs<T = Record<string, any>>(
  refOrQuery: DomainCollectionRef | DomainQueryRef
): Promise<DomainQuerySnap<T>> {
  const colRef = refOrQuery.kind === "query" ? refOrQuery.target : refOrQuery;
  const constraints = refOrQuery.kind === "query" ? refOrQuery.constraints : [];
  const { serverFilters, orderField, orderDir, limitCount } = extractQueryParams(constraints);
  const bearerToken = await getAdminBearerToken();

  let rawItems: Array<Record<string, any>>;
  if (colRef.parentDocId && colRef.subcollectionName) {
    rawItems = await fetchAdminSubcollection<Record<string, any>>(
      colRef.collectionName,
      colRef.parentDocId,
      colRef.subcollectionName,
      {
        orderBy: orderField,
        orderDir,
        limit: limitCount,
        bearerToken,
      }
    );
  } else {
    rawItems = await fetchAdminCollection<Record<string, any>>(colRef.collectionName, {
      filters: serverFilters,
      orderBy: orderField,
      orderDir,
      limit: hasCompoundConstraints(constraints) ? Math.max(limitCount || 1500, 1500) : limitCount,
      bearerToken,
    });
  }

  const finalItems = applyClientPostProcessing(rawItems, constraints);
  return buildQuerySnap<T & Record<string, any>>(colRef, finalItems as Array<T & Record<string, any>>);
}

export async function getDoc<T = Record<string, any>>(
  docRef: DomainDocRef
): Promise<DomainDocSnap<T>> {
  const bearerToken = await getAdminBearerToken();
  const item = await fetchAdminDoc<Record<string, any>>(docRef.collectionName, docRef.id, {
    bearerToken,
  });
  if (!item) {
    return {
      id: docRef.id,
      ref: docRef,
      exists: () => false,
      data: () => undefined,
    };
  }
  const { id: _ignored, ...rest } = item;
  return {
    id: docRef.id,
    ref: docRef,
    exists: () => true,
    data: () => ({ ...rest } as unknown as T),
  };
}

export async function addDoc(
  colRef: DomainCollectionRef,
  data: Record<string, any>
): Promise<DomainDocRef> {
  const bearerToken = await getAdminBearerToken();
  const payload = expandDotPaths(data);
  const res = await createAdminRecord(colRef.collectionName, payload, { bearerToken });
  return {
    kind: "doc",
    collectionName: colRef.collectionName,
    parentDocId: colRef.parentDocId,
    subcollectionName: colRef.subcollectionName,
    id: res.id,
    path: `${colRef.path}/${res.id}`,
  };
}

export async function setDoc(
  docRef: DomainDocRef,
  data: Record<string, any>,
  options?: { merge?: boolean }
): Promise<void> {
  const bearerToken = await getAdminBearerToken();
  let existing: Record<string, any> | undefined;
  if (containsIncrementOrArrayUnion(data)) {
    existing =
      (await fetchAdminDoc<Record<string, any>>(docRef.collectionName, docRef.id, { bearerToken })) ||
      undefined;
  }
  const payload = expandDotPaths(data, existing);
  if (options?.merge) {
    await updateAdminRecord(docRef.collectionName, docRef.id, payload, {
      merge: true,
      bearerToken,
    });
  } else {
    await createAdminRecord(docRef.collectionName, payload, {
      id: docRef.id,
      merge: false,
      bearerToken,
    });
  }
}

export async function updateDoc(
  docRef: DomainDocRef,
  data: Record<string, any>
): Promise<void> {
  const bearerToken = await getAdminBearerToken();
  let existing: Record<string, any> | undefined;
  const hasDotKeys = Object.keys(data).some((k) => k.includes("."));
  if (hasDotKeys || containsIncrementOrArrayUnion(data)) {
    existing =
      (await fetchAdminDoc<Record<string, any>>(docRef.collectionName, docRef.id, { bearerToken })) ||
      undefined;
  }
  const payload = expandDotPaths(data, existing);
  await updateAdminRecord(docRef.collectionName, docRef.id, payload, {
    merge: true,
    bearerToken,
  });
}

export async function deleteDoc(docRef: DomainDocRef): Promise<void> {
  const bearerToken = await getAdminBearerToken();
  await deleteAdminRecord(docRef.collectionName, docRef.id, { bearerToken });
}

export function onSnapshot<T = Record<string, any>>(
  refOrQuery: DomainCollectionRef | DomainQueryRef | DomainDocRef,
  onNext: (snapshot: any) => void,
  onError?: (error: any) => void
): () => void {
  if (refOrQuery.kind === "doc") {
    const docRef = refOrQuery;
    let active = true;
    const emit = async () => {
      try {
        const snap = await getDoc<T>(docRef);
        if (active) onNext(snap);
      } catch (err) {
        if (active && onError) onError(err);
      }
    };
    void emit();
    const unsub = subscribeAdminCollection<Record<string, any>>(
      docRef.collectionName,
      (items) => {
        if (!active) return;
        const found = items.find((i) => i.id === docRef.id);
        if (!found) {
          onNext({
            id: docRef.id,
            ref: docRef,
            exists: () => false,
            data: () => undefined,
          });
          return;
        }
        const { id: _ignored, ...rest } = found;
        onNext({
          id: docRef.id,
          ref: docRef,
          exists: () => true,
          data: () => ({ ...rest } as unknown as T),
        });
      },
      { limit: 500, onError }
    );
    return () => {
      active = false;
      unsub();
    };
  }

  const colRef = refOrQuery.kind === "query" ? refOrQuery.target : refOrQuery;
  const constraints = refOrQuery.kind === "query" ? refOrQuery.constraints : [];
  const { serverFilters, orderField, orderDir, limitCount } = extractQueryParams(constraints);

  return subscribeAdminCollection<Record<string, any>>(
    colRef.collectionName,
    (items) => {
      const processed = applyClientPostProcessing(items, constraints);
      onNext(buildQuerySnap<T & Record<string, any>>(colRef, processed as Array<T & Record<string, any>>));
    },
    {
      filters: serverFilters,
      orderBy: orderField,
      orderDir,
      limit: hasCompoundConstraints(constraints) ? Math.max(limitCount || 1500, 1500) : limitCount,
      onError,
    }
  );
}

export interface DomainWriteBatch {
  set(docRef: DomainDocRef, data: Record<string, any>, options?: { merge?: boolean }): DomainWriteBatch;
  update(docRef: DomainDocRef, data: Record<string, any>): DomainWriteBatch;
  delete(docRef: DomainDocRef): DomainWriteBatch;
  commit(): Promise<void>;
}

export function writeBatch(_db?: unknown): DomainWriteBatch {
  const ops: AdminBatchOperation[] = [];
  const batch: DomainWriteBatch = {
    set(docRef, data, options) {
      ops.push({
        op: options?.merge ? "update" : "create",
        collection: docRef.collectionName,
        id: docRef.id,
        data: expandDotPaths(data),
        merge: Boolean(options?.merge),
      });
      return batch;
    },
    update(docRef, data) {
      ops.push({
        op: "update",
        collection: docRef.collectionName,
        id: docRef.id,
        data: expandDotPaths(data),
        merge: true,
      });
      return batch;
    },
    delete(docRef) {
      ops.push({
        op: "delete",
        collection: docRef.collectionName,
        id: docRef.id,
      });
      return batch;
    },
    async commit() {
      if (ops.length === 0) return;
      const bearerToken = await getAdminBearerToken();
      const CHUNK = 350;
      for (let i = 0; i < ops.length; i += CHUNK) {
        await executeAdminBatch(ops.slice(i, i + CHUNK), { bearerToken });
      }
    },
  };
  return batch;
}

export interface DomainTransaction {
  get<T = Record<string, any>>(docRef: DomainDocRef): Promise<DomainDocSnap<T>>;
  set(docRef: DomainDocRef, data: Record<string, any>, options?: { merge?: boolean }): DomainTransaction;
  update(docRef: DomainDocRef, data: Record<string, any>): DomainTransaction;
  delete(docRef: DomainDocRef): DomainTransaction;
}

export async function runTransaction<T>(
  _db: unknown,
  updateFunction: (tx: DomainTransaction) => Promise<T>
): Promise<T> {
  const ops: AdminBatchOperation[] = [];
  const readCache = new Map<string, Record<string, any> | undefined>();

  const tx: DomainTransaction = {
    async get<D = Record<string, any>>(docRef: DomainDocRef): Promise<DomainDocSnap<D>> {
      const snap = await getDoc<D>(docRef);
      readCache.set(docRef.path, snap.data() as Record<string, any> | undefined);
      return snap;
    },
    set(docRef, data, options) {
      const existing = readCache.get(docRef.path);
      ops.push({
        op: options?.merge ? "update" : "create",
        collection: docRef.collectionName,
        id: docRef.id,
        data: expandDotPaths(data, existing),
        merge: Boolean(options?.merge),
      });
      return tx;
    },
    update(docRef, data) {
      const existing = readCache.get(docRef.path);
      ops.push({
        op: "update",
        collection: docRef.collectionName,
        id: docRef.id,
        data: expandDotPaths(data, existing),
        merge: true,
      });
      return tx;
    },
    delete(docRef) {
      ops.push({
        op: "delete",
        collection: docRef.collectionName,
        id: docRef.id,
      });
      return tx;
    },
  };

  const result = await updateFunction(tx);
  if (ops.length > 0) {
    const bearerToken = await getAdminBearerToken();
    await executeAdminBatch(ops, { bearerToken });
  }
  return result;
}
