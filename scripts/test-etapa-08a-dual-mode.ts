import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import express from "express";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../apps/api/src/db/schema.js";
import { apiRouter } from "../apps/api/src/routes/api.js";
import {
  activeDb,
  getActiveDataSourceMode,
  getActiveRepositoryRegistry,
  resetActiveDataSourceForTesting,
  setActiveDataSourceForTesting,
} from "../apps/api/src/repositories/dataSourceContext.js";
import {
  configureAuthServiceForTests,
} from "../apps/api/src/services/authService.js";
import { signAdminToken } from "../apps/api/src/middleware/adminSession.js";
import { subscribeRealtimeDomainEvents } from "../apps/api/src/services/realtimeEventBus.js";
import { configureSecurityStoreForTests } from "../apps/api/src/services/distributedSecurityStore.js";
import type { DataSourceMode } from "../apps/api/src/repositories/types.js";

// ============================================================================
// ISOLATED IN-MEMORY FIRESTORE MOCK (ZERO LIVE FIRESTORE CONTACT)
// ============================================================================

function deepClone<T>(v: T): T {
  if (v === null || v === undefined) return v;
  if (v instanceof Date) return new Date(v.getTime()) as unknown as T;
  if (Array.isArray(v)) return v.map(deepClone) as unknown as T;
  if (typeof v === "object") {
    const out: Record<string, any> = {};
    for (const [k, val] of Object.entries(v as Record<string, any>)) {
      if (val !== undefined) out[k] = deepClone(val);
    }
    return out as T;
  }
  return v;
}

function resolveMockSentinels(val: any, existingParent?: Record<string, any>, key?: string): any {
  if (val === undefined) return undefined;
  if (val === null) return null;
  if (val instanceof Date) return new Date(val.getTime());

  if (typeof val === "object") {
    const ctorName = val?.constructor?.name || "";
    const methodName = val?._methodName || "";
    if (ctorName === "ServerTimestampTransform" || methodName === "FieldValue.serverTimestamp") {
      return new Date();
    }
    if (ctorName === "DeleteTransform" || methodName === "FieldValue.delete") {
      return "__DELETE_SENTINEL__";
    }
    if (ctorName === "NumericIncrementTransform" || methodName === "FieldValue.increment") {
      const operand = Number(val._operand ?? val.operand ?? 0);
      const prev = existingParent && key ? Number(existingParent[key] ?? 0) || 0 : 0;
      return prev + operand;
    }
    if (ctorName === "ArrayUnionTransform" || methodName === "FieldValue.arrayUnion") {
      const els = Array.isArray(val._elements) ? val._elements : [];
      const prev =
        existingParent && key && Array.isArray(existingParent[key]) ? [...existingParent[key]] : [];
      for (const el of els) {
        if (!prev.includes(el)) prev.push(el);
      }
      return prev;
    }
    if (Array.isArray(val)) {
      return val.map((item) => resolveMockSentinels(item));
    }
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      const resolved = resolveMockSentinels(v, existingParent, k);
      if (resolved !== undefined && resolved !== "__DELETE_SENTINEL__") {
        out[k] = resolved;
      }
    }
    return out;
  }
  return val;
}

function applyMockUpdate(existing: Record<string, any>, patch: Record<string, any>): Record<string, any> {
  const next = deepClone(existing);
  for (const [rawKey, rawVal] of Object.entries(patch)) {
    if (!rawKey.includes(".")) {
      const resolved = resolveMockSentinels(rawVal, next, rawKey);
      if (resolved === "__DELETE_SENTINEL__") {
        delete next[rawKey];
      } else if (resolved !== undefined) {
        next[rawKey] = resolved;
      }
      continue;
    }
    const parts = rawKey.split(".");
    let cursor = next;
    for (let i = 0; i < parts.length - 1; i++) {
      if (typeof cursor[parts[i]] !== "object" || cursor[parts[i]] === null) {
        cursor[parts[i]] = {};
      }
      cursor = cursor[parts[i]];
    }
    const leaf = parts[parts.length - 1];
    const resolved = resolveMockSentinels(rawVal, cursor, leaf);
    if (resolved === "__DELETE_SENTINEL__") {
      delete cursor[leaf];
    } else if (resolved !== undefined) {
      cursor[leaf] = resolved;
    }
  }
  return next;
}

function getNested(obj: Record<string, any>, field: string): any {
  if (field in obj) return obj[field];
  return field.split(".").reduce((acc, part) => (acc == null ? undefined : acc[part]), obj);
}

function createIsolatedMemoryFirestore() {
  const store = new Map<string, Map<string, Record<string, any>>>();
  let autoIdSeq = 0;

  const getColMap = (colPath: string) => {
    let m = store.get(colPath);
    if (!m) {
      m = new Map();
      store.set(colPath, m);
    }
    return m;
  };

  const makeDocRef = (colPath: string, docId: string): any => {
    const ref: any = {
      id: docId,
      path: `${colPath}/${docId}`,
      collection(subName: string) {
        return makeColRef(`${colPath}/${docId}/${subName}`);
      },
      async get() {
        const data = getColMap(colPath).get(docId);
        return {
          id: docId,
          exists: data !== undefined,
          ref,
          data: () => (data !== undefined ? deepClone(data) : undefined),
        };
      },
      async create(data: Record<string, any>) {
        const m = getColMap(colPath);
        if (m.has(docId)) {
          const err: any = new Error(`Document already exists: ${colPath}/${docId}`);
          err.code = 6;
          throw err;
        }
        m.set(docId, applyMockUpdate({}, data));
      },
      async set(data: Record<string, any>, options?: { merge?: boolean }) {
        const m = getColMap(colPath);
        const existing = m.get(docId);
        if (options?.merge && existing) {
          m.set(docId, applyMockUpdate(existing, data));
        } else {
          m.set(docId, applyMockUpdate({}, data));
        }
      },
      async update(data: Record<string, any>) {
        const m = getColMap(colPath);
        const existing = m.get(docId) || {};
        m.set(docId, applyMockUpdate(existing, data));
      },
      async delete() {
        getColMap(colPath).delete(docId);
      },
    };
    return ref;
  };

  const makeQuery = (
    colPath: string,
    filters: Array<{ field: string; op: string; value: any }> = [],
    orders: Array<{ field: string; dir: "asc" | "desc" }> = [],
    lim?: number
  ): any => ({
    where(field: string, op: string, value: any) {
      return makeQuery(colPath, [...filters, { field, op, value }], orders, lim);
    },
    orderBy(field: string, dir: "asc" | "desc" = "asc") {
      return makeQuery(colPath, filters, [...orders, { field, dir }], lim);
    },
    limit(n: number) {
      return makeQuery(colPath, filters, orders, n);
    },
    async get() {
      const m = getColMap(colPath);
      let entries = Array.from(m.entries()).map(([id, data]) => ({ id, data: deepClone(data) }));
      for (const f of filters) {
        entries = entries.filter(({ data }) => {
          const actual = getNested(data, f.field);
          if (f.op === "==") return actual === f.value;
          if (f.op === "!=") return actual !== f.value;
          if (f.op === ">") return actual > f.value;
          if (f.op === ">=") return actual >= f.value;
          if (f.op === "<") return actual < f.value;
          if (f.op === "<=") return actual <= f.value;
          if (f.op === "in") return Array.isArray(f.value) && f.value.includes(actual);
          if (f.op === "array-contains") return Array.isArray(actual) && actual.includes(f.value);
          return true;
        });
      }
      if (orders.length > 0) {
        entries.sort((a, b) => {
          for (const o of orders) {
            const va = getNested(a.data, o.field);
            const vb = getNested(b.data, o.field);
            if (va === vb) continue;
            if (va == null) return o.dir === "asc" ? 1 : -1;
            if (vb == null) return o.dir === "asc" ? -1 : 1;
            const cmp = va < vb ? -1 : 1;
            return o.dir === "asc" ? cmp : -cmp;
          }
          return 0;
        });
      }
      if (typeof lim === "number" && lim > 0) {
        entries = entries.slice(0, lim);
      }
      const docs = entries.map(({ id, data }) => ({
        id,
        exists: true,
        ref: makeDocRef(colPath, id),
        data: () => deepClone(data),
      }));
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
    id: colPath.split("/").pop() || colPath,
    path: colPath,
    ...makeQuery(colPath),
    doc(id?: string) {
      const docId = id && id.trim() ? id.trim() : `mock_${++autoIdSeq}_${Date.now().toString(36)}`;
      return makeDocRef(colPath, docId);
    },
    async add(data: Record<string, any>) {
      const docId = `mock_${++autoIdSeq}_${Date.now().toString(36)}`;
      const ref = makeDocRef(colPath, docId);
      await ref.set(data);
      return ref;
    },
  });

  return {
    collection: (name: string) => makeColRef(name),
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
        async get(refOrQuery: any) {
          return refOrQuery.get();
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
      const res = await fn(tx);
      for (const op of ops) await op();
      return res;
    },
  };
}

// ============================================================================
// ISOLATED PGLITE INSTANCE (88 TABLES FROM DRIZZLE MIGRATIONS)
// ============================================================================

async function createIsolatedPgliteDb() {
  const pglite = new PGlite();
  await pglite.exec("SET TIME ZONE 'America/Sao_Paulo';");
  const db = drizzle(pglite, { schema });
  await migrate(db, { migrationsFolder: path.resolve("drizzle") });
  return { pglite, db };
}

// ============================================================================
// HTTP TEST HARNESS
// ============================================================================

async function startTestApiServer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = express();
  app.use(express.json({ limit: "5mb" }));
  app.use("/api", apiRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object", "Failed to bind ephemeral port");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections?.();
        server.close((e) => (e ? reject(e) : resolve()));
      }),
  };
}

async function httpJson(
  baseUrl: string,
  method: string,
  urlPath: string,
  options?: { body?: any; bearerToken?: string; headers?: Record<string, string> }
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = { ...(options?.headers || {}) };
  if (options?.bearerToken) {
    headers.Authorization = `Bearer ${options.bearerToken}`;
  }
  if (options?.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

// ============================================================================
// DUAL-MODE PARITY TEST RUNNER (EXECUTES IDENTICAL SUITE IN FIREBASE & POSTGRES)
// ============================================================================

async function runFullFunctionalSuiteForMode(mode: DataSourceMode): Promise<void> {
  console.log(`\n====================================================================`);
  console.log(`  EXECUTANDO SUITE FUNCIONAL COMPLETA — DATA_SOURCE_MODE="${mode}"`);
  console.log(`====================================================================`);

  let pgliteRef: PGlite | null = null;
  let pgDbRef: ReturnType<typeof drizzle<typeof schema>> | null = null;

  if (mode === "postgres") {
    const pg = await createIsolatedPgliteDb();
    pgliteRef = pg.pglite;
    pgDbRef = pg.db;
    setActiveDataSourceForTesting({ mode: "postgres", postgresDb: pg.db as any });
    configureSecurityStoreForTests({
      disableFirestore: true,
      sqlExecutor: {
        query: async <T = Record<string, any>>(text: string, params?: unknown[]) => {
          const res = await pg.pglite.query<T>(text, params);
          return { rows: res.rows };
        },
      },
    });
  } else {
    const mockFb = createIsolatedMemoryFirestore();
    setActiveDataSourceForTesting({ mode: "firebase", firebaseDb: mockFb });
    configureSecurityStoreForTests({ disableFirestore: true, sqlExecutor: null });
  }

  // Configure isolated token verifier (no live Google/Firebase Auth network calls)
  configureAuthServiceForTests({
    adminPin: "1234",
    verifyFirebaseToken: async (token: string) => {
      if (token === "customer_token_alice") {
        return {
          uid: "fb_uid_alice_08a",
          email: "alice.cliente@example.com",
          email_verified: true,
          name: "Alice Cliente",
          iat: Math.floor(Date.now() / 1000) - 10,
          exp: Math.floor(Date.now() / 1000) + 3600,
        };
      }
      if (token === "customer_token_bob") {
        return {
          uid: "fb_uid_bob_08a",
          email: "bob.cliente@example.com",
          email_verified: true,
          name: "Bob Cliente",
          iat: Math.floor(Date.now() / 1000) - 10,
          exp: Math.floor(Date.now() / 1000) + 3600,
        };
      }
      throw new Error("Invalid test token");
    },
  });

  const server = await startTestApiServer();
  const capturedEvents: Array<{ collection: string; action: string }> = [];
  const unsubEvents = subscribeRealtimeDomainEvents((evt) => {
    capturedEvents.push({ collection: evt.collection, action: evt.action });
  });

  try {
    // ------------------------------------------------------------------------
    // PART 1: REPOSITORY REGISTRY PARITY (ALL 10 REPOSITORIES)
    // ------------------------------------------------------------------------
    const registry = getActiveRepositoryRegistry();
    assert.equal(registry.mode, mode, `Registry deve reportar mode="${mode}"`);

    const companies = await registry.companies.listAll();
    assert.ok(companies.length >= 1, "Deve retornar ao menos a empresa oficial");
    const officialCompany = await registry.companies.findById("pallyra");
    assert.equal(officialCompany?.id, "pallyra");

    // Seed authorized admin users (ADMINISTRADOR + ATENDIMENTO)
    await activeDb.collection("admin_users").doc("admin_julia_08a").set({
      email: "juualleixo@gmail.com",
      name: "Julia Aleixo",
      role: "ADMINISTRADOR",
      active: true,
      authUid: "admin_uid_julia",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await activeDb.collection("admin_users").doc("staff_atend_08a").set({
      email: "atendimento.teste@lapallyra.com",
      name: "Atendente Teste",
      role: "ATENDIMENTO",
      active: true,
      authUid: "staff_uid_atend",
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const resolvedAdmin = await registry.auth.resolveAdminUserByIdentity({
      email: "juualleixo@gmail.com",
    });
    assert.equal(resolvedAdmin?.role, "ADMINISTRADOR");
    assert.equal(resolvedAdmin?.active, true);

    // Legacy mappings
    await registry.legacyMappings.registerMapping({
      firebaseCollection: "orders",
      firebaseDocId: "legacy_ord_08a_1",
      postgresTable: "orders",
      postgresRecordId: "00000000-0000-4000-8000-000000000001",
      companyId: "pallyra",
      legacyCode: "PAL-LEG-01",
    });
    const foundMap = await registry.legacyMappings.findByFirebaseId("orders", "legacy_ord_08a_1");
    assert.equal(foundMap?.postgresRecordId, "00000000-0000-4000-8000-000000000001");

    // Customers: PF + PJ Multi-Department CNPJ Isolation
    const pfCustomer = await registry.customers.upsertFromLegacy({
      code: "CLI-08A-PF1",
      companyId: "pallyra",
      personType: "PF",
      name: "Maria Clara Silva",
      cpfCnpj: "123.456.789-01",
      email: "maria.clara@example.com",
      phone: "11999991111",
      contacts: [{ phone: "11999991111", isMain: true }],
      addresses: [
        {
          zipCode: "01310-100",
          street: "Av. Paulista",
          number: "1000",
          neighborhood: "Bela Vista",
          city: "São Paulo",
          state: "SP",
          isMain: true,
        },
      ],
    });
    assert.ok(pfCustomer.id);
    assert.equal((await registry.customers.findByIdWithRelations(pfCustomer.id))?.code, "CLI-08A-PF1");

    const pjDeptRh = await registry.customers.createPjDepartment({
      code: "CLI-08A-PJ-RH",
      companyId: "pallyra",
      cpfCnpj: "12.345.678/0001-99",
      department: "Recursos Humanos",
      name: "Empresa Alpha - RH",
      legalName: "Empresa Alpha Ltda",
      email: "rh@alpha.com",
    });
    const pjDeptMkt = await registry.customers.createPjDepartment({
      code: "CLI-08A-PJ-MKT",
      companyId: "pallyra",
      cpfCnpj: "12.345.678/0001-99",
      department: "Marketing",
      name: "Empresa Alpha - Marketing",
      legalName: "Empresa Alpha Ltda",
      email: "mkt@alpha.com",
    });
    assert.notEqual(pjDeptRh.id, pjDeptMkt.id, "Departamentos PJ com mesmo CNPJ devem ser registros isolados");

    const sameCnpjList = await registry.customers.findByCnpj("12.345.678/0001-99");
    assert.equal(sameCnpjList.length, 2, "Deve retornar os 2 departamentos PJ do mesmo CNPJ");

    let dupDeptFailed = false;
    try {
      await registry.customers.createPjDepartment({
        code: "CLI-08A-PJ-RH2",
        companyId: "pallyra",
        cpfCnpj: "12.345.678/0001-99",
        department: "Recursos Humanos",
        name: "Empresa Alpha - RH Duplicado",
      });
    } catch (err: any) {
      dupDeptFailed = Boolean(err);
    }
    assert.ok(dupDeptFailed, "Departamento PJ duplicado no mesmo CNPJ deve ser bloqueado");

    // Products + Inventory + Composition Cycle Guard + Purchase Order + Production Loss
    const repoProduct = await registry.products.upsertProductGraph({
      code: "KIT-08A-001",
      companyId: "pallyra",
      productName: "Caixa Padrinhos Premium",
      retailPrice: 189.9,
      currentPrice: 189.9,
      isKit: true,
      kitType: "kit_pronto",
      variationGroups: [
        {
          name: "Cor da Fita",
          options: [{ name: "Dourado", priceMode: "none", stock: 15 }],
        },
      ],
      wholesaleTiers: [{ minQty: 10, unitPrice: 159.9, productionDays: 7 }],
    });
    const fetchedProduct = await registry.products.findByIdWithDetails(repoProduct.id);
    assert.equal(fetchedProduct?.code, "KIT-08A-001");
    assert.equal(fetchedProduct?.variationGroups.length, 1);

    const conv = await registry.inventory.convertQuantity(2, "m", "cm");
    assert.equal(Number(conv.convertedQuantity), 200);

    const insumo = await registry.inventory.upsertInsumo({
      code: "INS-08A-001",
      companyId: "pallyra",
      name: "Fita Cetim Dourada",
      unit: "UN",
      quantity: 100,
      unitCost: 1.5,
    });
    const compA = await registry.inventory.upsertInsumo({
      code: "CMP-08A-A",
      companyId: "pallyra",
      name: "Laço Chanel",
      classification: "componente",
      isManufactured: true,
      unit: "UN",
      quantity: 10,
      unitCost: 3.0,
    });
    const compB = await registry.inventory.upsertInsumo({
      code: "CMP-08A-B",
      companyId: "pallyra",
      name: "Tampa Decorada",
      classification: "componente",
      isManufactured: true,
      unit: "UN",
      quantity: 10,
      unitCost: 5.0,
    });
    await registry.inventory.setComponentComposition(compA.id, [
      { childInsumoId: insumo.id, quantity: 2, unit: "UN" },
    ]);
    await registry.inventory.setComponentComposition(compB.id, [
      { childInsumoId: compA.id, quantity: 1, unit: "UN" },
    ]);
    let cycleBlocked = false;
    try {
      await registry.inventory.setComponentComposition(compA.id, [
        { childInsumoId: compB.id, quantity: 1, unit: "UN" },
      ]);
    } catch (err: any) {
      cycleBlocked = Boolean(err);
    }
    assert.ok(cycleBlocked, "Ciclo em composição de componentes deve ser bloqueado");

    const mov = await registry.inventory.recordStockMovement({
      companyId: "pallyra",
      insumoId: insumo.id,
      type: "saida",
      quantity: 15,
      unit: "UN",
      reason: "Teste 08A",
      idempotencyKey: `mov_${mode}_1`,
    });
    assert.equal(Number(mov.movement.newQuantity), 85);

    const eq = await registry.inventory.upsertEquipment({
      code: "EQ-08A-01",
      companyId: "pallyra",
      name: "Prensa Térmica 08A",
      acquisitionValue: 3500,
      estimatedUsefulLife: 5000,
      usageUnit: "minutos",
    });
    assert.ok(eq.id);

    const po = await registry.inventory.recordPurchaseOrderAndReceive({
      code: "PO-08A-001",
      companyId: "pallyra",
      supplierName: "Fitas Brasil",
      items: [
        {
          insumoId: insumo.id,
          nameSnapshot: "Fita Cetim Dourada",
          quantity: 20,
          unit: "UN",
          unitPrice: 1.4,
          totalPrice: 28.0,
        },
      ],
    });
    assert.equal(po.movementsCreated, 1);

    // Orders with idempotency, units & personalizations
    const order1 = await registry.orders.createOrderWithUnitsAndPersonalizations({
      orderCode: "LP-08A-1001",
      companyId: "pallyra",
      customerId: pfCustomer.id,
      subtotal: 379.8,
      total: 379.8,
      remainingAmount: 379.8,
      customerSnapshot: { name: pfCustomer.name, phone: pfCustomer.phone },
      idempotencyKeyHash: `idem_ord_${mode}_1`,
      items: [
        {
          productId: repoProduct.id,
          productNameSnapshot: repoProduct.productName,
          productSnapshot: { id: repoProduct.id, name: repoProduct.productName },
          quantity: 2,
          baseUnitPrice: 189.9,
          totalItem: 379.8,
          units: [
            { unitIndex: 1, label: "Padrinho João", gender: "masculino" },
            { unitIndex: 2, label: "Madrinha Ana", gender: "feminino" },
          ],
          personalizations: [
            {
              applicationScope: "individual",
              fieldKey: "monograma",
              fieldType: "text",
              label: "Monograma",
              targetUnitIndices: [1, 2],
              unitOverrides: { 1: "J&M", 2: "A&P" },
            },
          ],
        },
      ],
    });
    assert.equal(order1.units.length, 2);
    assert.ok(order1.personalizations.length >= 1);

    const order1Details = await registry.orders.findOrderDetails(order1.order.id);
    assert.equal(order1Details?.order.orderCode, "LP-08A-1001");

    const loss1 = await registry.productionLosses.recordLossOrRework({
      companyId: "pallyra",
      orderId: order1.order.id,
      recordKind: "rework",
      totalCost: 12.5,
      reason: "Ajuste de gravação",
      responsibleName: "Julia Aleixo",
      idempotencyKey: `idem_loss_${mode}_1`,
    });
    const lossReplay = await registry.productionLosses.recordLossOrRework({
      companyId: "pallyra",
      orderId: order1.order.id,
      recordKind: "rework",
      totalCost: 12.5,
      reason: "Ajuste de gravação",
      responsibleName: "Julia Aleixo",
      idempotencyKey: `idem_loss_${mode}_1`,
    });
    assert.equal(loss1.record.id, lossReplay.record.id, "Perda/retrabalho deve respeitar idempotency key");
    assert.equal(lossReplay.alreadyAccounted, true);

    // Finance: payments, cost snapshot, idempotent Mercado Pago settlement + divergence
    await registry.finance.recordOrderPayment({
      companyId: "pallyra",
      orderId: order1.order.id,
      amount: 189.9,
      paymentPhase: "signal",
      paymentMethod: "pix",
      status: "paid",
      paymentDate: "2026-10-01",
      mpPaymentId: `mp_pay_${mode}_1`,
      idempotencyKey: `pay_idem_${mode}_1`,
    });
    const snap = await registry.finance.upsertOrderCostSnapshot({
      companyId: "pallyra",
      orderId: order1.order.id,
      grossRevenue: 379.8,
      actualInsumosCost: 137.0,
      actualEquipmentCost: 12.0,
      marketplaceTaxesTotal: 10.0,
    });
    assert.ok(Number(snap.realizedProfit) > 150);

    const mp1 = await registry.finance.applyIdempotentMercadoPagoSettlement({
      companyId: "pallyra",
      orderId: order1.order.id,
      orderCode: order1.order.orderCode,
      mpPaymentId: `mp_settle_${mode}_1`,
      expectedAmount: 189.9,
      amountPaid: 185.0,
      paymentPhase: "remaining",
      paymentDate: "2026-10-05",
    });
    assert.equal(mp1.alreadyProcessed, false);
    assert.equal(mp1.status, "divergent_pending_review");
    const mp2 = await registry.finance.applyIdempotentMercadoPagoSettlement({
      companyId: "pallyra",
      orderId: order1.order.id,
      orderCode: order1.order.orderCode,
      mpPaymentId: `mp_settle_${mode}_1`,
      expectedAmount: 189.9,
      amountPaid: 185.0,
      paymentPhase: "remaining",
      paymentDate: "2026-10-05",
    });
    assert.equal(mp2.alreadyProcessed, true, "Liquidação Mercado Pago deve ser idempotente");

    // Integrations: Telegram dedup, SKU sequence, audit log, appearance
    const tg1 = await registry.integrations.acquireTelegramDedup({
      dedupKey: `tg_${mode}_1`,
      eventType: "order_paid",
    });
    const tg2 = await registry.integrations.acquireTelegramDedup({
      dedupKey: `tg_${mode}_1`,
      eventType: "order_paid",
    });
    assert.equal(tg1.acquired, true);
    assert.equal(tg2.acquired, false);
    await registry.integrations.markTelegramDedupSent(`tg_${mode}_1`);

    const seq1 = await registry.integrations.nextSkuCode("KIT");
    const seq2 = await registry.integrations.nextSkuCode("KIT");
    assert.equal(seq2.sequence, seq1.sequence + 1);
    await registry.integrations.appendAuditLog({
      correlationId: `corr_${mode}_08a`,
      companyId: "pallyra",
      actorUid: "admin_uid_julia",
      actorEmail: "juualleixo@gmail.com",
      actorRole: "ADMINISTRADOR",
      module: "orders",
      action: "verify_08a",
      resourceId: order1.order.id,
      resourceName: order1.order.orderCode,
    });
    await registry.integrations.upsertAppearanceStatusSettings({
      companyId: "pallyra",
      settingKey: "global_appearance",
      adminTheme: "clean",
      colorPalette: { primary: "#0F2C59", accent: "#D4AF37", background: "#FAF8F5" },
    });

    // Identity linking
    const link = await registry.auth.linkFirebaseToSupabaseIdentity({
      firebaseUid: "fb_uid_julia_08a",
      firebaseEmail: "juualleixo@gmail.com",
      supabaseUid: "00000000-0000-4000-8000-000000000888",
      supabaseEmail: "juualleixo@gmail.com",
      emailVerifiedOnBoth: true,
      role: "ADMINISTRADOR",
    });
    assert.equal(link.isActive, true);
    assert.equal(link.firebaseUid, "fb_uid_julia_08a");

    console.log(`  ✓ [1/5] Paridade dos 10 Repositories (${mode}) OK`);

    // ------------------------------------------------------------------------
    // PART 2: HTTP E2E — HEALTH, PUBLIC STOREFRONT & SANITIZATION
    // ------------------------------------------------------------------------
    const adminSigned = signAdminToken(3600, "juualleixo@gmail.com", {
      role: "ADMINISTRADOR",
      email: "juualleixo@gmail.com",
      uid: "admin_uid_julia",
      pinVerified: true,
    });
    const staffSigned = signAdminToken(3600, "atendimento.teste@lapallyra.com", {
      role: "ATENDIMENTO",
      email: "atendimento.teste@lapallyra.com",
      uid: "staff_uid_atend",
      pinVerified: true,
    });

    const healthRes = await httpJson(server.baseUrl, "GET", "/api/system/data-source");
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.body.mode, mode);
    assert.equal(healthRes.body.ready, true);

    // Create product via Admin API with internal cost & BOM
    const createProdRes = await httpJson(server.baseUrl, "POST", "/api/admin/domain/products", {
      bearerToken: adminSigned.token,
      body: {
        data: {
          name: "Kit Lavabo Luxo 08A",
          sku: "LAV-08A-01",
          price: 249.9,
          estimatedCost: 84.5,
          profitMargin: 66.2,
          bom: [{ insumoId: insumo.id, quantity: 3 }],
          active: true,
          visibleInStore: true,
          variations: [{ name: "Dourado", price: 249.9, estimatedCost: 84.5, stock: 12 }],
        },
      },
    });
    assert.equal(createProdRes.status, 201);
    const createdProdId = createProdRes.body.id;

    // Seed addon, campaign, coupon, prize, public_settings
    await httpJson(server.baseUrl, "POST", "/api/admin/domain/addons", {
      bearerToken: adminSigned.token,
      body: { data: { name: "Embalagem Veludo", price: 25, estimatedCost: 8, active: true } },
    });
    await httpJson(server.baseUrl, "POST", "/api/admin/domain/campaigns", {
      bearerToken: adminSigned.token,
      body: { data: { title: "Campanha Noivas 2026", active: true, priority: 10 } },
    });
    await httpJson(server.baseUrl, "POST", "/api/admin/domain/coupons", {
      bearerToken: adminSigned.token,
      body: { data: { code: "NOIVA10", discountType: "percentage", discountValue: 10, active: true } },
    });
    await httpJson(server.baseUrl, "POST", "/api/admin/domain/prizes", {
      bearerToken: adminSigned.token,
      body: { data: { name: "Mini Vela Aromática", active: true, probability: 50 } },
    });
    await httpJson(server.baseUrl, "POST", "/api/admin/domain/public_settings", {
      bearerToken: adminSigned.token,
      body: {
        id: "pallyra",
        data: {
          store_name: "LA PALLYRA",
          store_city: "São Paulo",
          store_state: "SP",
          mercadopago_token: "SECRET_SHOULD_BE_STRIPPED",
        },
      },
    });

    // Public catalog read MUST strip internal costs & BOM
    const pubProds = await httpJson(server.baseUrl, "GET", "/api/public/store/products");
    assert.equal(pubProds.status, 200);
    const pubKit = pubProds.body.items.find((p: any) => p.id === createdProdId);
    assert.ok(pubKit, "Produto público deve aparecer no catálogo");
    assert.equal(pubKit.estimatedCost, undefined, "estimatedCost NÃO pode vazar na API pública");
    assert.equal(pubKit.profitMargin, undefined, "profitMargin NÃO pode vazar na API pública");
    assert.equal(pubKit.bom, undefined, "BOM NÃO pode vazar na API pública");
    assert.equal(pubKit.variations?.[0]?.estimatedCost, undefined, "Custo de variação NÃO pode vazar");

    // Public access to sensitive collections MUST be blocked with 403
    const forbiddenOrders = await httpJson(server.baseUrl, "GET", "/api/public/store/orders");
    assert.equal(forbiddenOrders.status, 403);
    const forbiddenCustomers = await httpJson(server.baseUrl, "GET", "/api/public/store/customers");
    assert.equal(forbiddenCustomers.status, 403);

    // Public settings, prizes, coupons, feedbacks, suggestions, funnel
    const pubSettings = await httpJson(server.baseUrl, "GET", "/api/public/settings");
    assert.equal(pubSettings.status, 200);
    assert.equal(pubSettings.body.settings?.pallyra?.store_city, "São Paulo");
    assert.equal(pubSettings.body.settings?.pallyra?.mercadopago_token, undefined, "Segredos NUNCA podem vazar em settings públicas");

    const pubPrizes = await httpJson(server.baseUrl, "GET", "/api/data/prizes");
    assert.equal(pubPrizes.status, 200);
    assert.ok(pubPrizes.body.prizes.length >= 1);

    const fbRes = await httpJson(server.baseUrl, "POST", "/api/public/feedbacks", {
      body: { name: "Camila", text: "Acabamento impecável!", stars: 5, status: "approved" },
    });
    assert.equal(fbRes.status, 201);

    const sugRes = await httpJson(server.baseUrl, "POST", "/api/public/suggestions", {
      body: { name: "Camila", message: "Adoraria ver mais opções em azul royal" },
    });
    assert.equal(sugRes.status, 201);

    const funnelRes = await httpJson(server.baseUrl, "POST", "/api/public/checkout-funnel", {
      body: { step: "checkout_started", itemsCount: 2, cartTotal: 499.8 },
    });
    assert.equal(funnelRes.status, 201);

    console.log(`  ✓ [2/5] Site Público, Catálogo Sanitizado e Submissões (${mode}) OK`);

    // ------------------------------------------------------------------------
    // PART 3: CUSTOMER PORTAL + OWNERSHIP ISOLATION
    // ------------------------------------------------------------------------
    const regAlice = await httpJson(server.baseUrl, "POST", "/api/customer/register", {
      bearerToken: "customer_token_alice",
      body: {
        name: "Alice Cliente",
        phone: "11988887777",
        contact: "11988887777",
        city: "São Paulo",
        state: "SP",
      },
    });
    assert.ok(regAlice.status === 200 || regAlice.status === 201, `Register failed: ${JSON.stringify(regAlice.body)}`);
    assert.equal(regAlice.body.success, true);

    const meAlice = await httpJson(server.baseUrl, "GET", "/api/customer/me", {
      bearerToken: "customer_token_alice",
    });
    assert.equal(meAlice.status, 200);
    assert.ok(meAlice.body.customers?.length >= 1);

    const favRes = await httpJson(server.baseUrl, "PUT", "/api/customer/favorites", {
      bearerToken: "customer_token_alice",
      body: { favorites: [createdProdId] },
    });
    assert.equal(favRes.status, 200);
    assert.deepEqual(favRes.body.favorites, [createdProdId]);

    const cartRes = await httpJson(server.baseUrl, "PUT", "/api/customer/cart", {
      bearerToken: "customer_token_alice",
      body: { cart: [{ productId: createdProdId, quantity: 2 }] },
    });
    assert.equal(cartRes.status, 200);

    const memCreate = await httpJson(server.baseUrl, "POST", "/api/customer/portal/memories", {
      bearerToken: "customer_token_alice",
      body: { title: "Casamento Alice & Pedro", date: "2026-10-12" },
    });
    assert.equal(memCreate.status, 201);
    const memId = memCreate.body.id;

    // Cross-customer isolation: Bob CANNOT update or delete Alice's memory!
    const bobUpdate = await httpJson(server.baseUrl, "PATCH", `/api/customer/portal/memories/${memId}`, {
      bearerToken: "customer_token_bob",
      body: { title: "Tentativa indevida" },
    });
    assert.equal(bobUpdate.status, 403, "Cliente B não pode alterar registro de Cliente A");

    const aliceMemList = await httpJson(server.baseUrl, "GET", "/api/customer/portal/memories", {
      bearerToken: "customer_token_alice",
    });
    assert.equal(aliceMemList.status, 200);
    assert.equal(aliceMemList.body.items.length, 1);

    console.log(`  ✓ [3/5] Portal do Cliente, Favoritos, Carrinho e Isolamento (${mode}) OK`);

    // ------------------------------------------------------------------------
    // PART 4: GIFT LISTS, ORDERS, VERSIONING, TRACKING, ART APPROVAL & CHECKLIST
    // ------------------------------------------------------------------------
    const glSave = await httpJson(server.baseUrl, "POST", "/api/admin/gift-lists", {
      bearerToken: adminSigned.token,
      body: {
        code: "CASAMENTO2026",
        title: "Lista Alice & Pedro",
        companyId: "pallyra",
        items: [{ id: createdProdId, name: "Kit Lavabo Luxo 08A", price: 249.9, status: "disponivel" }],
      },
    });
    assert.ok(glSave.status === 200 || glSave.status === 201, `Gift list save failed: ${JSON.stringify(glSave.body)}`);
    const glPub = await httpJson(server.baseUrl, "GET", "/api/public/gift-lists/CASAMENTO2026");
    assert.equal(glPub.status, 200);
    assert.equal(glPub.body.status, "found");

    // Admin creates order via domain/controller
    const ordCreate = await httpJson(server.baseUrl, "POST", "/api/admin/orders", {
      bearerToken: adminSigned.token,
      body: {
        customerName: "Alice Cliente",
        customerContact: "11988887777",
        companyId: "pallyra",
        deliveryType: "retirada",
        deliveryDate: "2026-11-20",
        status: "waiting_production",
        total: 499.8,
        items: [
          {
            id: "item_1",
            productId: createdProdId,
            productName: "Kit Lavabo Luxo 08A",
            quantity: 2,
            price: 249.9,
            personalizationList: ["Alice", "Pedro"],
          },
        ],
      },
    });
    assert.ok(ordCreate.status === 200 || ordCreate.status === 201, `Create order failed: ${JSON.stringify(ordCreate.body)}`);
    const httpOrderId = ordCreate.body.id || ordCreate.body.order?.id;
    assert.ok(httpOrderId, "ID do pedido criado deve ser retornado");

    // Delivery reschedule
    const resched = await httpJson(
      server.baseUrl,
      "POST",
      `/api/admin/orders/${httpOrderId}/reschedule-delivery`,
      {
        bearerToken: adminSigned.token,
        body: {
          newDate: "2026-11-25",
          reason: "Solicitação da noiva",
        },
      }
    );
    assert.equal(resched.status, 200, `Reschedule failed: ${JSON.stringify(resched.body)}`);

    // Production checklist (individual unit)
    const { extractOrderChecklistUnits } = await import("../packages/domain-rules/src/unitChecklist.js");
    const fetchedOrder = await httpJson(
      server.baseUrl,
      "GET",
      `/api/admin/domain/orders/${httpOrderId}`,
      { bearerToken: adminSigned.token }
    );
    assert.equal(fetchedOrder.status, 200);
    const extractedUnits = extractOrderChecklistUnits(fetchedOrder.body.item || {});
    assert.ok(extractedUnits.length >= 2, `Expected >=2 checklist units, got ${extractedUnits.length}`);

    const chk = await httpJson(
      server.baseUrl,
      "POST",
      `/api/admin/orders/${httpOrderId}/production-checklist`,
      {
        bearerToken: adminSigned.token,
        body: {
          unitId: extractedUnits[0].id,
          action: "complete",
        },
      }
    );
    assert.equal(chk.status, 200, `Checklist failed: ${JSON.stringify(chk.body)}`);

    // Tracking link generation + public lookup
    const trackLink = await httpJson(
      server.baseUrl,
      "POST",
      `/api/admin/orders/${httpOrderId}/tracking-link`,
      { bearerToken: adminSigned.token }
    );
    assert.equal(trackLink.status, 200, `Tracking link failed: ${JSON.stringify(trackLink.body)}`);
    assert.ok(trackLink.body.code && trackLink.body.trackingToken);

    const pubTrack = await httpJson(
      server.baseUrl,
      "GET",
      `/api/public/tracking/${encodeURIComponent(trackLink.body.code)}?t=${encodeURIComponent(trackLink.body.trackingToken)}`
    );
    assert.equal(pubTrack.status, 200, `Public tracking failed: ${JSON.stringify(pubTrack.body)}`);

    // Review / Art Approval link generation + public read
    const revLink = await httpJson(
      server.baseUrl,
      "POST",
      `/api/admin/orders/${httpOrderId}/review-link`,
      { bearerToken: adminSigned.token }
    );
    assert.equal(revLink.status, 200, `Review link failed: ${JSON.stringify(revLink.body)}`);
    assert.ok(revLink.body.code && revLink.body.reviewToken);

    const pubRev = await httpJson(
      server.baseUrl,
      "GET",
      `/api/public/order-review/${encodeURIComponent(revLink.body.code)}?t=${encodeURIComponent(revLink.body.reviewToken)}`
    );
    assert.equal(pubRev.status, 200, `Public order-review failed: ${JSON.stringify(pubRev.body)}`);

    console.log(`  ✓ [4/5] Lista de Presentes, Pedidos, Reagendamento, Checklist, Rastreio e Aprovação (${mode}) OK`);

    // ------------------------------------------------------------------------
    // PART 5: ADMIN ERP, INVENTORY, RBAC, ATOMIC BATCH, CONCURRENCY & REALTIME
    // ------------------------------------------------------------------------
    const invCreate = await httpJson(server.baseUrl, "POST", "/api/inventory/insumos", {
      bearerToken: adminSigned.token,
      body: {
        name: "Caixa Rígida 20x20",
        unit: "UN",
        currentStock: 50,
        minStock: 10,
        unitCost: 14.5,
      },
    });
    assert.ok(invCreate.status === 200 || invCreate.status === 201, `Insumo create failed: ${JSON.stringify(invCreate.body)}`);

    const invList = await httpJson(server.baseUrl, "GET", "/api/inventory/insumos", {
      bearerToken: adminSigned.token,
    });
    assert.equal(invList.status, 200);
    assert.ok(invList.body.insumos?.length >= 1);

    // Trackable link admin creation
    const tlCreate = await httpJson(server.baseUrl, "POST", "/api/admin/links", {
      bearerToken: adminSigned.token,
      body: {
        name: "Link Instagram Bio 08A",
        destinationUrl: "https://www.byjuliaaleixo.online/",
        channelHint: "instagram",
      },
    });
    assert.ok(tlCreate.status === 200 || tlCreate.status === 201, `Trackable link failed: ${JSON.stringify(tlCreate.body)}`);

    // Atomic batch across multiple ERP collections (finance + suppliers + equipamentos)
    const batchRes = await httpJson(server.baseUrl, "POST", "/api/admin/domain/batch", {
      bearerToken: adminSigned.token,
      body: {
        operations: [
          {
            op: "create",
            collection: "finance",
            data: { type: "entrada", amount: 249.9, description: "Sinal Kit 08A", category: "Vendas" },
          },
          {
            op: "create",
            collection: "suppliers",
            data: { name: "Fornecedor Embalagens SP", phone: "1133334444" },
          },
          {
            op: "create",
            collection: "equipamentos",
            data: { name: "Laser CO2 08A", type: "laser", energyConsumptionKw: 2.2 },
          },
        ],
      },
    });
    assert.equal(batchRes.status, 200);
    assert.equal(batchRes.body.count, 3);

    // RBAC Enforcement: ATENDIMENTO cannot create in finance!
    const rbacDenied = await httpJson(server.baseUrl, "POST", "/api/admin/domain/finance", {
      bearerToken: staffSigned.token,
      body: { data: { type: "saida", amount: 999, description: "Bloqueado" } },
    });
    assert.equal(rbacDenied.status, 403, "ATENDIMENTO não deve poder escrever em finance");
    assert.equal(rbacDenied.body.code, "INSUFFICIENT_ROLE_PERMISSION");

    // Optimistic Concurrency Control (409 CONCURRENCY_CONFLICT on stale expectedUpdatedAt)
    const staleUpdate = await httpJson(
      server.baseUrl,
      "PATCH",
      `/api/admin/domain/products/${createdProdId}`,
      {
        bearerToken: adminSigned.token,
        body: {
          expectedUpdatedAt: "2020-01-01T00:00:00.000Z",
          data: { price: 199.9 },
        },
      }
    );
    assert.equal(staleUpdate.status, 409, "Atualização com timestamp desatualizado deve retornar 409");
    assert.equal(staleUpdate.body.code, "CONCURRENCY_CONFLICT");

    // Realtime Event Bus emitted domain events
    assert.ok(
      capturedEvents.some((e) => e.collection === "products" && e.action === "create"),
      "Realtime bus deve emitir eventos em criações de domínio"
    );
    assert.ok(
      capturedEvents.some((e) => e.collection === "finance" && e.action === "create"),
      "Realtime bus deve emitir eventos em commits de lote"
    );

    // Verify exact 88-table invariant in PostgreSQL mode
    if (mode === "postgres" && pgDbRef) {
      const tableCountRes = await pgDbRef.execute(sql`
        SELECT count(*)::int AS cnt
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      `);
      const count = Number((tableCountRes.rows?.[0] as any)?.cnt ?? 0);
      assert.equal(count, 88, `Invariante de 88 tabelas violada: encontradas ${count} tabelas`);
    }

    console.log(`  ✓ [5/5] Admin ERP, Estoque, RBAC, Lote Atômico, Concorrência 409 e Realtime (${mode}) OK`);
  } finally {
    unsubEvents();
    await server.close();
    configureAuthServiceForTests(null);
    resetActiveDataSourceForTesting();
    if (pgliteRef) {
      await pgliteRef.close();
    }
  }
}

// ============================================================================
// CLIENT DIRECT FIRESTORE AUDIT + DEFAULT MODE GUARD
// ============================================================================

function verifyZeroClientFirestoreImports(): void {
  const dirs = ["apps/site/src", "apps/admin/src"];
  const offenders: string[] = [];

  function walk(dir: string) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) {
        const content = fs.readFileSync(full, "utf8");
        if (/from\s+["']firebase\/firestore["']/.test(content)) {
          offenders.push(full);
        }
      }
    }
  }

  dirs.forEach(walk);
  assert.deepEqual(
    offenders,
    [],
    `Encontradas importações diretas de firebase/firestore no frontend: ${offenders.join(", ")}`
  );
}

async function main(): Promise<void> {
  if (!process.env.ADMIN_SESSION_SECRET) {
    process.env.ADMIN_SESSION_SECRET = "etapa-08a-isolated-test-hmac-secret-32chars-ok";
  }

  // 1. Default DATA_SOURCE_MODE must stay "firebase"
  const defaultMode = getActiveDataSourceMode(undefined, {});
  assert.equal(defaultMode, "firebase", 'DATA_SOURCE_MODE padrão DEVE permanecer "firebase"');

  // 2. Zero direct firebase/firestore imports in apps/site and apps/admin
  verifyZeroClientFirestoreImports();
  console.log("✓ Auditoria Frontend: ZERO importações diretas de firebase/firestore em apps/site e apps/admin");
  console.log('✓ Guard Padrão: DATA_SOURCE_MODE padrão preservado como "firebase"');

  // 3. Execute full functional parity suite in BOTH modes
  await runFullFunctionalSuiteForMode("firebase");
  await runFullFunctionalSuiteForMode("postgres");

  console.log("\n====================================================================");
  console.log("  ETAPA 08A — SUITE DUAL-MODE (FIREBASE + POSTGRESQL): 100% VERDE!");
  console.log("====================================================================\n");
}

main().catch((err) => {
  console.error("\n[ETAPA 08A TEST FAILED]", err);
  process.exit(1);
});
