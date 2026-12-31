import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Adaptador Firestore REST API v1 para o backend (`DATA_SOURCE_MODE=firebase`)
 * quando nenhuma credencial de Service Account (`FIREBASE_SERVICE_ACCOUNT_KEY`)
 * está configurada no ambiente (ex.: preview do AI Studio ou dev local).
 *
 * - Usa exclusivamente a configuração pública do projeto (`firebase-applet-config.json`).
 * - Avalia integralmente as `firestore.rules` nativamente no servidor do Firestore.
 * - Propaga automaticamente o Firebase ID Token (`Authorization: Bearer`) da requisição
 *   via `AsyncLocalStorage` quando presente.
 * - Nunca substitui o Firebase Admin SDK quando `FIREBASE_SERVICE_ACCOUNT_KEY` está configurado
 *   nem o `PostgresRelationalStore` quando `DATA_SOURCE_MODE=postgres`.
 */

interface FirestoreRestConfig {
  projectId: string;
  databaseId: string;
  apiKey: string;
}

const requestAuthTokenStorage = new AsyncLocalStorage<string | null>();

export function runWithFirestoreRestAuthToken<T>(token: string | null, fn: () => T): T {
  return requestAuthTokenStorage.run(token, fn);
}

let cachedConfig: FirestoreRestConfig | null | undefined = undefined;

function loadFirestoreRestConfig(): FirestoreRestConfig | null {
  if (cachedConfig !== undefined) return cachedConfig;

  const candidates = [
    path.resolve(process.cwd(), "firebase-applet-config.json"),
    path.resolve(process.cwd(), "../../firebase-applet-config.json"),
    path.resolve(process.cwd(), "../firebase-applet-config.json"),
  ];

  let fileCfg: Record<string, any> | null = null;
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        fileCfg = JSON.parse(fs.readFileSync(candidate, "utf8"));
        break;
      }
    } catch {
      // try next path
    }
  }

  const projectId = String(
    process.env.FIREBASE_PROJECT_ID || fileCfg?.projectId || ""
  ).trim();
  const databaseId = String(
    process.env.FIRESTORE_DATABASE_ID || fileCfg?.firestoreDatabaseId || "(default)"
  ).trim();
  const apiKey = String(
    process.env.FIREBASE_WEB_API_KEY ||
      process.env.VITE_FIREBASE_API_KEY ||
      fileCfg?.apiKey ||
      ""
  ).trim();

  if (
    !projectId ||
    !apiKey ||
    projectId === "remixed-project-id" ||
    databaseId === "remixed-firestore-database-id"
  ) {
    cachedConfig = null;
    return null;
  }

  cachedConfig = { projectId, databaseId, apiKey };
  return cachedConfig;
}

export function isFirestoreRestFallbackConfigured(): boolean {
  return loadFirestoreRestConfig() !== null;
}

// ============================================================================
// FIRESTORE REST VALUE CODEC
// ============================================================================

function decodeFirestoreValue(val: any): any {
  if (!val || typeof val !== "object") return undefined;
  if ("nullValue" in val) return null;
  if ("booleanValue" in val) return Boolean(val.booleanValue);
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return Number(val.doubleValue);
  if ("stringValue" in val) return String(val.stringValue);
  if ("timestampValue" in val) return String(val.timestampValue);
  if ("bytesValue" in val) return String(val.bytesValue);
  if ("referenceValue" in val) return String(val.referenceValue);
  if ("geoPointValue" in val) return val.geoPointValue;
  if ("arrayValue" in val) {
    const values = Array.isArray(val.arrayValue?.values) ? val.arrayValue.values : [];
    return values.map(decodeFirestoreValue);
  }
  if ("mapValue" in val) {
    const fields = val.mapValue?.fields || {};
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function decodeFirestoreDocFields(fields?: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  if (!fields || typeof fields !== "object") return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

function encodeFirestoreValue(val: any): any {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (val instanceof Date) {
    return { timestampValue: val.toISOString() };
  }
  if (typeof val === "object" && typeof val.toDate === "function") {
    try {
      return { timestampValue: val.toDate().toISOString() };
    } catch {
      return { timestampValue: new Date().toISOString() };
    }
  }
  if (typeof val === "boolean") {
    return { booleanValue: val };
  }
  if (typeof val === "number") {
    if (!Number.isFinite(val)) return { nullValue: null };
    if (Number.isInteger(val) && Math.abs(val) <= Number.MAX_SAFE_INTEGER) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (typeof val === "string") {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.filter((v) => v !== undefined).map(encodeFirestoreValue),
      },
    };
  }
  if (typeof val === "object") {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        fields[k] = encodeFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function encodeFirestoreFields(obj: Record<string, any>): Record<string, any> {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = encodeFirestoreValue(v);
    }
  }
  return fields;
}

// ============================================================================
// FIELD VALUE SENTINEL & QUERY HELPERS
// ============================================================================

function deepClone<T>(val: T): T {
  if (val === null || val === undefined) return val;
  try {
    return structuredClone(val);
  } catch {
    return JSON.parse(JSON.stringify(val));
  }
}

function resolveFieldValueTransforms(
  base: Record<string, any>,
  patch: Record<string, any>
): Record<string, any> {
  const result: Record<string, any> = { ...base };
  const nowIso = new Date().toISOString();

  for (const [key, rawVal] of Object.entries(patch)) {
    if (rawVal === undefined) continue;
    const ctorName = rawVal && typeof rawVal === "object" ? rawVal.constructor?.name : "";

    if (ctorName === "ServerTimestampTransform") {
      setNestedField(result, key, nowIso);
      continue;
    }
    if (ctorName === "DeleteTransform") {
      deleteNestedField(result, key);
      continue;
    }
    if (ctorName === "NumericIncrementTransform") {
      const operand = Number((rawVal as any).operand ?? 0);
      const prev = Number(getNestedField(result, key) ?? 0);
      setNestedField(result, key, (Number.isFinite(prev) ? prev : 0) + operand);
      continue;
    }
    if (ctorName === "ArrayUnionTransform") {
      const elems = Array.isArray((rawVal as any).elements) ? (rawVal as any).elements : [];
      const prev = Array.isArray(getNestedField(result, key)) ? [...getNestedField(result, key)] : [];
      for (const el of elems) {
        if (!prev.some((p) => JSON.stringify(p) === JSON.stringify(el))) prev.push(el);
      }
      setNestedField(result, key, prev);
      continue;
    }
    if (ctorName === "ArrayRemoveTransform") {
      const elems = Array.isArray((rawVal as any).elements) ? (rawVal as any).elements : [];
      const prev = Array.isArray(getNestedField(result, key)) ? getNestedField(result, key) : [];
      setNestedField(
        result,
        key,
        prev.filter((p: any) => !elems.some((e: any) => JSON.stringify(p) === JSON.stringify(e)))
      );
      continue;
    }

    if (rawVal instanceof Date) {
      setNestedField(result, key, rawVal.toISOString());
    } else if (rawVal && typeof rawVal === "object" && !Array.isArray(rawVal) && !key.includes(".")) {
      const cleanedSub = resolveFieldValueTransforms({}, rawVal);
      setNestedField(result, key, cleanedSub);
    } else {
      setNestedField(result, key, rawVal);
    }
  }

  return result;
}

function getNestedField(obj: Record<string, any>, fieldPath: string): any {
  if (!obj) return undefined;
  if (fieldPath in obj) return obj[fieldPath];
  return fieldPath.split(".").reduce((acc, part) => (acc == null ? undefined : acc[part]), obj);
}

function setNestedField(obj: Record<string, any>, fieldPath: string, value: any): void {
  if (!fieldPath.includes(".")) {
    obj[fieldPath] = value;
    return;
  }
  const parts = fieldPath.split(".");
  let curr = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (!curr[part] || typeof curr[part] !== "object" || Array.isArray(curr[part])) {
      curr[part] = {};
    }
    curr = curr[part];
  }
  curr[parts[parts.length - 1]] = value;
}

function deleteNestedField(obj: Record<string, any>, fieldPath: string): void {
  if (!fieldPath.includes(".")) {
    delete obj[fieldPath];
    return;
  }
  const parts = fieldPath.split(".");
  let curr = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!curr[parts[i]] || typeof curr[parts[i]] !== "object") return;
    curr = curr[parts[i]];
  }
  delete curr[parts[parts.length - 1]];
}

function matchesWhere(
  doc: Record<string, any>,
  filter: { field: string; op: string; value: any }
): boolean {
  const actual = getNestedField(doc, filter.field);
  const expected = filter.value;
  switch (filter.op) {
    case "==":
      return actual === expected;
    case "!=":
      return actual !== expected;
    case "<":
      return actual != null && expected != null && actual < expected;
    case "<=":
      return actual != null && expected != null && actual <= expected;
    case ">":
      return actual != null && expected != null && actual > expected;
    case ">=":
      return actual != null && expected != null && actual >= expected;
    case "in":
      return Array.isArray(expected) && expected.includes(actual);
    case "not-in":
      return Array.isArray(expected) && !expected.includes(actual);
    case "array-contains":
      return Array.isArray(actual) && actual.includes(expected);
    case "array-contains-any":
      return (
        Array.isArray(actual) &&
        Array.isArray(expected) &&
        expected.some((v) => actual.includes(v))
      );
    default:
      return true;
  }
}

function compareFieldValues(a: any, b: any): number {
  if (a === b) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

// ============================================================================
// REST ADAPTER IMPLEMENTATION
// ============================================================================

export function createFirestoreRestAdapter(): any {
  const cfg = loadFirestoreRestConfig();
  if (!cfg) {
    throw new Error("Configuração pública do Firebase (firebase-applet-config.json) não encontrada.");
  }

  const baseDocumentsUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(cfg.databaseId)}/documents`;

  function buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const token = requestAuthTokenStorage.getStore();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  function splitCollectionPath(colPath: string): { parentDocPath: string; collectionId: string } {
    const clean = colPath.replace(/^\/+|\/+$/g, "");
    const parts = clean.split("/");
    const collectionId = parts[parts.length - 1];
    const parentDocPath = parts.slice(0, -1).join("/");
    return { parentDocPath, collectionId };
  }

  async function restGetDoc(colPath: string, docId: string): Promise<Record<string, any> | null> {
    const cleanCol = colPath.replace(/^\/+|\/+$/g, "");
    const url = `${baseDocumentsUrl}/${cleanCol}/${encodeURIComponent(docId)}?key=${encodeURIComponent(
      cfg.apiKey
    )}`;
    const res = await fetch(url, {
      method: "GET",
      headers: buildHeaders(),
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      const err: any = new Error(txt || `Firestore REST GET failed (${res.status})`);
      err.code = res.status === 403 ? "PERMISSION_DENIED" : String(res.status);
      throw err;
    }
    const json = (await res.json()) as { fields?: Record<string, any> };
    return decodeFirestoreDocFields(json.fields);
  }

  async function restRunQuery(
    colPath: string,
    limitHint?: number
  ): Promise<Array<{ id: string; data: Record<string, any> }>> {
    const { parentDocPath, collectionId } = splitCollectionPath(colPath);
    const parentPrefix = parentDocPath ? `/${parentDocPath}` : "";
    const url = `${baseDocumentsUrl}${parentPrefix}:runQuery?key=${encodeURIComponent(cfg.apiKey)}`;
    const structuredQuery: Record<string, any> = {
      from: [{ collectionId }],
    };
    if (typeof limitHint === "number" && Number.isFinite(limitHint) && limitHint > 0) {
      structuredQuery.limit = Math.min(2000, Math.floor(limitHint));
    }

    const res = await fetch(url, {
      method: "POST",
      headers: buildHeaders(),
      body: JSON.stringify({ structuredQuery }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      const err: any = new Error(txt || `Firestore REST runQuery failed (${res.status})`);
      err.code = res.status === 403 ? "PERMISSION_DENIED" : String(res.status);
      throw err;
    }
    const rows = (await res.json()) as Array<{ document?: { name?: string; fields?: Record<string, any> } }>;
    const docs: Array<{ id: string; data: Record<string, any> }> = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row?.document?.name) continue;
      const docNameParts = row.document.name.split("/");
      const id = docNameParts[docNameParts.length - 1];
      docs.push({
        id,
        data: decodeFirestoreDocFields(row.document.fields),
      });
    }
    return docs;
  }

  async function restWriteDoc(
    colPath: string,
    docId: string,
    payload: Record<string, any>,
    options?: { existsPrecondition?: boolean }
  ): Promise<void> {
    const cleanCol = colPath.replace(/^\/+|\/+$/g, "");
    const params = new URLSearchParams({ key: cfg.apiKey });
    if (options?.existsPrecondition !== undefined) {
      params.set("currentDocument.exists", String(options.existsPrecondition));
    }
    const url = `${baseDocumentsUrl}/${cleanCol}/${encodeURIComponent(docId)}?${params.toString()}`;
    const res = await fetch(url, {
      method: "PATCH",
      headers: buildHeaders(),
      body: JSON.stringify({ fields: encodeFirestoreFields(payload) }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      const err: any = new Error(txt || `Firestore REST PATCH failed (${res.status})`);
      if (res.status === 409 || txt.includes("ALREADY_EXISTS")) {
        err.code = 6;
      } else if (res.status === 403) {
        err.code = "PERMISSION_DENIED";
      } else {
        err.code = String(res.status);
      }
      throw err;
    }
  }

  async function restDeleteDoc(colPath: string, docId: string): Promise<void> {
    const cleanCol = colPath.replace(/^\/+|\/+$/g, "");
    const url = `${baseDocumentsUrl}/${cleanCol}/${encodeURIComponent(docId)}?key=${encodeURIComponent(
      cfg.apiKey
    )}`;
    const res = await fetch(url, {
      method: "DELETE",
      headers: buildHeaders(),
    });
    if (!res.ok && res.status !== 404) {
      const txt = await res.text().catch(() => "");
      const err: any = new Error(txt || `Firestore REST DELETE failed (${res.status})`);
      err.code = res.status === 403 ? "PERMISSION_DENIED" : String(res.status);
      throw err;
    }
  }

  const makeDocRef = (colPath: string, docId: string): any => {
    const ref: any = {
      id: docId,
      path: `${colPath}/${docId}`,
      collection(subName: string) {
        return makeColRef(`${colPath}/${docId}/${subName}`);
      },
      async get() {
        const data = await restGetDoc(colPath, docId);
        return {
          id: docId,
          exists: data !== null,
          ref,
          data: () => (data !== null ? deepClone(data) : undefined),
        };
      },
      async create(data: Record<string, any>) {
        const next = resolveFieldValueTransforms({}, data);
        await restWriteDoc(colPath, docId, next, { existsPrecondition: false });
      },
      async set(data: Record<string, any>, options?: { merge?: boolean }) {
        let base: Record<string, any> = {};
        if (options?.merge) {
          const existing = await restGetDoc(colPath, docId);
          if (existing) base = existing;
        }
        const next = resolveFieldValueTransforms(base, data);
        await restWriteDoc(colPath, docId, next);
      },
      async update(data: Record<string, any>) {
        const existing = await restGetDoc(colPath, docId);
        if (!existing) {
          throw new Error(`Documento não encontrado para atualização: ${colPath}/${docId}`);
        }
        const next = resolveFieldValueTransforms(existing, data);
        await restWriteDoc(colPath, docId, next);
      },
      async delete() {
        await restDeleteDoc(colPath, docId);
      },
    };
    return ref;
  };

  const makeQuery = (
    colPath: string,
    filters: Array<{ field: string; op: string; value: any }> = [],
    orders: Array<{ field: string; dir: "asc" | "desc" }> = [],
    lim?: number,
    startAfterCursor: unknown[] | null = null
  ): any => ({
    where(field: string, op: string, value: any) {
      return makeQuery(colPath, [...filters, { field, op, value }], orders, lim, startAfterCursor);
    },
    orderBy(field: string, dir: "asc" | "desc" = "asc") {
      return makeQuery(colPath, filters, [...orders, { field, dir }], lim, startAfterCursor);
    },
    startAfter(...args: unknown[]) {
      return makeQuery(colPath, filters, orders, lim, args);
    },
    limit(n: number) {
      return makeQuery(colPath, filters, orders, n, startAfterCursor);
    },
    async get() {
      // Only push limit down to Firestore when there are no client-side filters/orders/cursors
      const serverLimit =
        filters.length === 0 && orders.length === 0 && !startAfterCursor ? lim : undefined;
      let entries = await restRunQuery(colPath, serverLimit);
      for (const f of filters) {
        entries = entries.filter(({ data }) => matchesWhere(data, f));
      }
      if (orders.length > 0) {
        entries.sort((a, b) => {
          for (const ord of orders) {
            const cmp = compareFieldValues(
              getNestedField(a.data, ord.field),
              getNestedField(b.data, ord.field)
            );
            if (cmp !== 0) return ord.dir === "desc" ? -cmp : cmp;
          }
          return 0;
        });
      }
      if (startAfterCursor && startAfterCursor.length > 0) {
        const first = startAfterCursor[0] as any;
        if (first && typeof first === "object" && typeof first.id === "string" && typeof first.data === "function") {
          const idx = entries.findIndex((e) => e.id === first.id);
          if (idx >= 0) {
            entries = entries.slice(idx + 1);
          }
        }
      }
      if (typeof lim === "number" && lim >= 0) {
        entries = entries.slice(0, lim);
      }
      const docs = entries.map(({ id, data }) => {
        const ref = makeDocRef(colPath, id);
        return {
          id,
          exists: true,
          ref,
          data: () => deepClone(data),
        };
      });
      return {
        docs,
        empty: docs.length === 0,
        size: docs.length,
        forEach(cb: (d: any) => void) {
          docs.forEach(cb);
        },
      };
    },
  });

  const makeColRef = (colPath: string): any => ({
    ...makeQuery(colPath),
    id: colPath.split("/").pop() || colPath,
    path: colPath,
    doc(id?: string) {
      const resolvedId =
        id && id.trim() ? id.trim() : crypto.randomBytes(10).toString("hex");
      return makeDocRef(colPath, resolvedId);
    },
    async add(data: Record<string, any>) {
      const id = crypto.randomBytes(10).toString("hex");
      const ref = makeDocRef(colPath, id);
      await ref.set(data);
      return ref;
    },
  });

  return {
    mode: "firebase_rest_fallback",
    collection: makeColRef,
    batch() {
      const ops: Array<() => Promise<void>> = [];
      const b = {
        set(ref: any, data: Record<string, any>, opts?: { merge?: boolean }) {
          ops.push(() => ref.set(data, opts));
          return b;
        },
        update(ref: any, data: Record<string, any>) {
          ops.push(() => ref.update(data));
          return b;
        },
        delete(ref: any) {
          ops.push(() => ref.delete());
          return b;
        },
        async commit() {
          for (const op of ops) await op();
        },
      };
      return b;
    },
    async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      const ops: Array<() => Promise<void>> = [];
      const tx = {
        async get(target: any) {
          return target.get();
        },
        async getAll(...refs: any[]) {
          return Promise.all(refs.map((r) => r.get()));
        },
        set(ref: any, data: Record<string, any>, opts?: { merge?: boolean }) {
          ops.push(() => ref.set(data, opts));
          return tx;
        },
        update(ref: any, data: Record<string, any>) {
          ops.push(() => ref.update(data));
          return tx;
        },
        delete(ref: any) {
          ops.push(() => ref.delete());
          return tx;
        },
      };
      const result = await fn(tx);
      for (const op of ops) await op();
      return result;
    },
  };
}
