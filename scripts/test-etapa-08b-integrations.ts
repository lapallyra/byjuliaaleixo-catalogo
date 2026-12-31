import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import express from "express";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../apps/api/src/db/schema.js";
import { apiRouter } from "../apps/api/src/routes/api.js";
import { trackableLinkController } from "../apps/api/src/controllers/trackableLinkController.js";
import {
  activeDb,
  getActiveDataSourceMode,
  resetActiveDataSourceForTesting,
  setActiveDataSourceForTesting,
} from "../apps/api/src/repositories/dataSourceContext.js";
import { configureAuthServiceForTests } from "../apps/api/src/services/authService.js";
import { signAdminToken } from "../apps/api/src/middleware/adminSession.js";
import { configureSecurityStoreForTests } from "../apps/api/src/services/distributedSecurityStore.js";
import { configureMercadoPagoForTests } from "../apps/api/src/controllers/paymentController.js";
import {
  configureTelegramTransportForTests,
  dispatchTelegramMessage,
  getTelegramPublicStatus,
  listTelegramLogs,
  resendTelegramLog,
  saveTelegramPreferences,
  testTelegramConnection,
} from "../apps/api/src/services/telegramService.js";
import {
  buildAdminOrderUrl,
  dispatchNewOrderTelegramNotification,
} from "../apps/api/src/services/telegramOrderNotification.js";
import {
  configureOwnershipDeliveryForTests,
  createOwnershipVerificationChallenge,
  verifyOwnershipChallengeCode,
} from "../apps/api/src/services/pendingOwnershipVerificationService.js";
import {
  buildOrderLabelPDF,
  buildOrderQuotePDF,
  buildOrderThermalReceiptPDF,
  buildActiveOrdersVerificationPDF,
} from "../apps/admin/src/utils/pdfGenerator.js";
import {
  computeThermalContinuousHeightMm,
  THERMAL_PAPER_WIDTH_MM,
} from "../apps/admin/src/utils/thermalPrint.js";
import { validateStaticPixEmvPayload } from "../apps/admin/src/utils/pixQrValidation.js";
import {
  buildWhatsappUrl,
  normalizeWhatsappLinkDigits,
  isValidPixEmvPayload,
  shouldShowStaticPixOnThermalReceipt,
} from "../packages/domain-rules/src/index.js";
import type { DataSourceMode } from "../apps/api/src/repositories/types.js";
import type { Order, SiteSettings } from "../packages/contracts/src/index.js";

// ============================================================================
// ISOLATED IN-MEMORY FIRESTORE MOCK (ZERO LIVE FIRESTORE / ZERO REAL CHARGES)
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
        prev.push(deepClone(el));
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

function toComparable(v: any): any {
  if (v == null) return null;
  if (v instanceof Date) return v.getTime();
  if (typeof v?.toMillis === "function") return v.toMillis();
  if (typeof v?.seconds === "number") return v.seconds * 1000;
  return v;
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
      collection(sub: string) {
        return makeColRef(`${colPath}/${docId}/${sub}`);
      },
      async get() {
        const val = getColMap(colPath).get(docId);
        return {
          id: docId,
          exists: val !== undefined,
          ref,
          data: () => (val !== undefined ? deepClone(val) : undefined),
        };
      },
      async create(data: Record<string, any>) {
        const m = getColMap(colPath);
        if (m.has(docId)) {
          const err: any = new Error(`ALREADY_EXISTS: ${colPath}/${docId}`);
          err.code = 6;
          throw err;
        }
        m.set(docId, applyMockUpdate({}, data));
      },
      async set(data: Record<string, any>, opts?: { merge?: boolean }) {
        const m = getColMap(colPath);
        const prev = opts?.merge ? m.get(docId) || {} : {};
        m.set(docId, applyMockUpdate(prev, data));
      },
      async update(data: Record<string, any>) {
        const m = getColMap(colPath);
        const prev = m.get(docId);
        if (!prev) throw new Error(`NOT_FOUND: ${colPath}/${docId}`);
        m.set(docId, applyMockUpdate(prev, data));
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
    lim?: number,
    cursor?: any[]
  ): any => ({
    where(field: string, op: string, value: any) {
      return makeQuery(colPath, [...filters, { field, op, value }], orders, lim, cursor);
    },
    orderBy(field: string, dir: "asc" | "desc" = "asc") {
      return makeQuery(colPath, filters, [...orders, { field, dir }], lim, cursor);
    },
    startAfter(...args: any[]) {
      return makeQuery(colPath, filters, orders, lim, args);
    },
    limit(n: number) {
      return makeQuery(colPath, filters, orders, n, cursor);
    },
    async get() {
      let entries = Array.from(getColMap(colPath).entries()).map(([id, data]) => ({
        id,
        data: deepClone(data),
      }));
      for (const f of filters) {
        entries = entries.filter(({ id, data }) => {
          const left = f.field === "__name__" ? id : getNested(data, f.field);
          const right = f.value;
          switch (f.op) {
            case "==":
              return left === right;
            case "!=":
              return left !== right;
            case "<":
              return toComparable(left) < toComparable(right);
            case "<=":
              return toComparable(left) <= toComparable(right);
            case ">":
              return toComparable(left) > toComparable(right);
            case ">=":
              return toComparable(left) >= toComparable(right);
            case "in":
              return Array.isArray(right) && right.includes(left);
            case "array-contains":
              return Array.isArray(left) && left.includes(right);
            default:
              return true;
          }
        });
      }
      if (orders.length > 0) {
        entries.sort((a, b) => {
          for (const o of orders) {
            const av = toComparable(o.field === "__name__" ? a.id : getNested(a.data, o.field));
            const bv = toComparable(o.field === "__name__" ? b.id : getNested(b.data, o.field));
            if (av === bv) continue;
            if (av == null) return o.dir === "asc" ? -1 : 1;
            if (bv == null) return o.dir === "asc" ? 1 : -1;
            const cmp = av < bv ? -1 : 1;
            return o.dir === "asc" ? cmp : -cmp;
          }
          return 0;
        });
      }
      if (cursor && cursor.length > 0) {
        const first = cursor[0];
        if (first && typeof first === "object" && typeof first.id === "string") {
          const idx = entries.findIndex((e) => e.id === first.id);
          if (idx >= 0) entries = entries.slice(idx + 1);
        }
      }
      if (typeof lim === "number") {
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
    ...makeQuery(colPath),
    id: colPath.split("/").pop() || colPath,
    path: colPath,
    doc(id?: string) {
      const resolvedId = id && id.trim() ? id.trim() : `mem_${++autoIdSeq}`;
      return makeDocRef(colPath, resolvedId);
    },
    async add(data: Record<string, any>) {
      const id = `mem_${++autoIdSeq}`;
      const ref = makeDocRef(colPath, id);
      await ref.set(data);
      return ref;
    },
  });

  return {
    mode: "firebase_memory_mock",
    collection: makeColRef,
    batch() {
      const ops: Array<() => Promise<void>> = [];
      const b = {
        set(ref: any, data: any, opts?: { merge?: boolean }) {
          ops.push(() => ref.set(data, opts));
          return b;
        },
        update(ref: any, data: any) {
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
        set(ref: any, data: any, opts?: { merge?: boolean }) {
          ops.push(() => ref.set(data, opts));
          return tx;
        },
        update(ref: any, data: any) {
          ops.push(() => ref.update(data));
          return tx;
        },
        delete(ref: any) {
          ops.push(() => ref.delete());
          return tx;
        },
      };
      const out = await fn(tx);
      for (const op of ops) await op();
      return out;
    },
  };
}

// ============================================================================
// HTTP TEST HARNESS
// ============================================================================

async function startTestServer() {
  const app = express();
  app.set("trust proxy", true);
  app.use(express.json({ limit: "2mb" }));
  app.use("/api", apiRouter);
  app.get("/r/:codigo", trackableLinkController.redirectByCode);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function reqJson(
  baseUrl: string,
  method: string,
  urlPath: string,
  opts: {
    body?: any;
    headers?: Record<string, string>;
  } = {}
) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(opts.headers || {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    redirect: "manual",
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

function signMpWebhook(secret: string, dataId: string, requestId: string, ts: number): string {
  const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`;
  const v1 = crypto.createHmac("sha256", secret).update(manifest).digest("hex");
  return `ts=${ts},v1=${v1}`;
}

const VALID_TEST_PIX_EMV =
  "00020126580014br.gov.bcb.pix0136f8a92c11-7e91-4d34-9c12-123456789abc5204000053039865406150.005802BR5925MADRINHA PERSONALIZADOS6009SAO PAULO62150511PED08BTEST16304ABCD";

// ============================================================================
// CORE DUAL-MODE INTEGRATION SUITE (FIREBASE + POSTGRES)
// ============================================================================

async function runModeSuite(mode: DataSourceMode): Promise<void> {
  console.log(`\n============================================================`);
  console.log(`[ETAPA 08B] Executando suíte completa em modo: ${mode.toUpperCase()}`);
  console.log(`============================================================`);

  let pglite: PGlite | null = null;
  const sentTelegramPayloads: Array<{ method: string; text?: string; chatId?: unknown }> = [];
  const sentEmails: Array<{ toEmail: string; code: string; verificationUrl: string }> = [];
  const sentWhatsapps: Array<{ e164Phone: string; code: string; verificationUrl: string }> = [];

  // Configure isolated environment variables (NEVER live secrets)
  const prevEnv = {
    MERCADOPAGO_WEBHOOK_SECRET: process.env.MERCADOPAGO_WEBHOOK_SECRET,
    MERCADOPAGO_COLLECTOR_ID: process.env.MERCADOPAGO_COLLECTOR_ID,
    TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
    TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    WHATSAPP_API_URL: process.env.WHATSAPP_API_URL,
    WHATSAPP_API_TOKEN: process.env.WHATSAPP_API_TOKEN,
    ADMIN_APP_URL: process.env.ADMIN_APP_URL,
    ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET,
    TRACKABLE_LINKS_SALT: process.env.TRACKABLE_LINKS_SALT,
  };

  process.env.MERCADOPAGO_WEBHOOK_SECRET = "test_mp_webhook_secret_08b_only";
  process.env.MERCADOPAGO_COLLECTOR_ID = "998877665";
  process.env.TELEGRAM_BOT_TOKEN = "123456789:AABBCCDDEEFFGGHHIIJJKKLLMMNNOOPPQQR";
  process.env.TELEGRAM_CHAT_ID = "-1009988776655";
  process.env.RESEND_API_KEY = "re_test_simulated_only_08b";
  process.env.WHATSAPP_API_URL = "https://simulated-whatsapp.local/send";
  process.env.WHATSAPP_API_TOKEN = "wa_test_simulated_only_08b";
  process.env.ADMIN_APP_URL = "https://admin.byjuliaaleixo.online";
  process.env.ADMIN_SESSION_SECRET = "etapa-08b-isolated-test-hmac-secret-32chars-ok";
  process.env.TRACKABLE_LINKS_SALT = "test-salt-etapa08b-privacy";

  const simulatedMpPayments = new Map<string, any>();

  try {
    if (mode === "postgres") {
      pglite = new PGlite();
      const db = drizzle(pglite, { schema });
      await migrate(db, {
        migrationsFolder: path.resolve(process.cwd(), "drizzle"),
      });

      // Verify exact 88-table invariant
      const tableCountRes = await db.execute(
        sql`SELECT count(*)::int AS cnt FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
      );
      const tableCount = Number((tableCountRes.rows?.[0] as any)?.cnt || 0);
      assert.equal(tableCount, 88, `Invariante das 88 tabelas violado: encontrado ${tableCount}`);

      // Seed companies required by FK constraints
      await db.execute(
        sql`INSERT INTO companies (id, display_name, short_name, order_prefix, is_primary, is_historical, active) VALUES
          ('madrinha', 'Madrinha dos Personalizados', 'Madrinha', 'MD', true, false, true),
          ('lapallyra', 'LA PALLYRA', 'LA PALLYRA', 'LP', false, true, true),
          ('pallyra', 'Pallyra', 'Pallyra', 'PA', false, true, true)
        ON CONFLICT (id) DO NOTHING`
      );

      setActiveDataSourceForTesting({ mode: "postgres", postgresDb: db as any });
    } else {
      const memDb = createIsolatedMemoryFirestore();
      setActiveDataSourceForTesting({ mode: "firebase", firebaseDb: memDb as any });
    }

    // Configure isolated auth & security stores
    configureSecurityStoreForTests(null);
    const adminEmail = "admin.08b@byjuliaaleixo.online";
    const adminUid = "uid-admin-08b";
    configureAuthServiceForTests({
      verifyFirebaseToken: async (token: string) => {
        if (token === "mock-admin-id-token") {
          return {
            uid: adminUid,
            email: adminEmail,
            email_verified: true,
            name: "Admin 08B",
          };
        }
        throw new Error("Invalid test token");
      },
    });

    // Seed admin user document in activeDb too
    await activeDb.collection("admin_users").doc(adminEmail).set({
      email: adminEmail,
      authUid: adminUid,
      name: "Admin 08B",
      role: "ADMINISTRADOR",
      active: true,
    });

    const adminSigned = signAdminToken(3600, adminEmail, {
      uid: adminUid,
      email: adminEmail,
      role: "ADMINISTRADOR",
      pinVerified: true,
    });

    const adminHeaders = {
      Authorization: `Bearer ${adminSigned.token}`,
    };

    // Configure simulated transports (ZERO live external requests)
    let tgMsgSeq = 1000;
    configureTelegramTransportForTests(async (method, payload) => {
      sentTelegramPayloads.push({
        method,
        text: typeof payload?.text === "string" ? payload.text : undefined,
        chatId: payload?.chat_id,
      });
      if (method === "getMe") {
        return { ok: true, statusCode: 200, data: { id: 123456, username: "lapallyra_test_bot" } };
      }
      if (method === "getChat") {
        return { ok: true, statusCode: 200, data: { id: -1009988776655, title: "Ateliê LA PALLYRA (Simulado)" } };
      }
      return { ok: true, statusCode: 200, data: { message_id: ++tgMsgSeq } };
    });

    configureOwnershipDeliveryForTests({
      sendEmail: async (params) => {
        sentEmails.push({
          toEmail: params.toEmail,
          code: params.code,
          verificationUrl: params.verificationUrl,
        });
        return true;
      },
      sendWhatsapp: async (params) => {
        sentWhatsapps.push({
          e164Phone: params.e164Phone,
          code: params.code,
          verificationUrl: params.verificationUrl,
        });
        return true;
      },
    });

    let mpPaymentSeq = 700000;
    configureMercadoPagoForTests({
      createPreference: async (payload) => ({
        id: `pref_sim_${++mpPaymentSeq}`,
        init_point: `https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref_sim_${mpPaymentSeq}`,
        sandbox_init_point: `https://sandbox.mercadopago.com.br/checkout/v1/redirect?pref_id=pref_sim_${mpPaymentSeq}`,
        external_reference: payload?.body?.external_reference,
      }),
      createPayment: async (payload) => {
        const id = String(++mpPaymentSeq);
        const body = payload?.body || {};
        const paymentObj = {
          id,
          status: "pending",
          status_detail: "pending_waiting_transfer",
          transaction_amount: Number(body.transaction_amount || 0),
          currency_id: "BRL",
          collector_id: 998877665,
          external_reference: body.external_reference,
          date_of_expiration: body.date_of_expiration,
          metadata: body.metadata || {},
          point_of_interaction: {
            transaction_data: {
              qr_code: VALID_TEST_PIX_EMV,
            },
          },
        };
        simulatedMpPayments.set(id, paymentObj);
        return paymentObj;
      },
      getPayment: async ({ id }) => {
        const found = simulatedMpPayments.get(String(id));
        if (!found) {
          throw new Error(`Simulated MP payment ${id} not found`);
        }
        return found;
      },
    });

    const server = await startTestServer();

    try {
      // ======================================================================
      // 1. TELEGRAM SETTINGS, CONNECTION TEST, DEDUP, LOGS & ADMIN SUBDOMAIN
      // ======================================================================
      const savedPrefs = await saveTelegramPreferences({
        telegram_enabled: true,
        notify_new_order: true,
        notify_payment_confirmed: true,
        notify_order_canceled: true,
        notify_order_completed: true,
      });
      assert.equal(savedPrefs.preferences.telegram_enabled, true);

      const connTest = await testTelegramConnection();
      assert.equal(connTest.ok, true, "testTelegramConnection deve validar getMe + getChat + sendMessage");
      assert.equal(connTest.connected, true);

      const tgStatus = await getTelegramPublicStatus();
      assert.equal(tgStatus.configured, true);
      assert.equal(tgStatus.connected, true);
      assert.equal((tgStatus as any).telegram_bot_token, undefined, "Nunca expor token do bot no status público");

      // Official admin URL helper
      const adminUrl = buildAdminOrderUrl("PED-08B-001");
      assert.equal(
        adminUrl,
        "https://admin.byjuliaaleixo.online/pedidos/PED-08B-001",
        "Link administrativo deve apontar para o subdomínio oficial admin.byjuliaaleixo.online"
      );

      // New order notification for PJ with department + deduplication check
      const tgCountBeforeOrder = sentTelegramPayloads.filter((p) => p.method === "sendMessage").length;
      const newOrderTg1 = await dispatchNewOrderTelegramNotification({
        order: {
          id: "ord_08b_pj_1",
          code: "PED-08B-PJ1",
          companyId: "madrinha",
          customerName: "Prefeitura Municipal Exemplo LTDA",
          customerType: "PJ",
          customerCpfCnpj: "12345678000199",
          customerDepartment: "Secretaria de Educação",
          customerPhone: "11988887777",
          total: 420.5,
          subtotal: 420.5,
          status: "waiting_payment",
          paymentStatus: "pending",
          paymentMethod: "pix",
          items: [
            {
              id: "prod_08b_1",
              product_name: "Caneca Porcelana Premium",
              quantity: 10,
              retail_price: 42.05,
              current_price: 42.05,
            },
          ],
        } as any,
        orderId: "ord_08b_pj_1",
        source: "test_08b",
      });
      assert.equal(newOrderTg1.ok, true);
      assert.equal(newOrderTg1.status, "sent");

      // Duplicate dispatch for the exact same order MUST be suppressed
      const newOrderTgDup = await dispatchNewOrderTelegramNotification({
        order: {
          id: "ord_08b_pj_1",
          code: "PED-08B-PJ1",
          companyId: "madrinha",
          customerName: "Prefeitura Municipal Exemplo LTDA",
          total: 420.5,
          items: [{ id: "prod_08b_1", product_name: "Caneca Porcelana Premium", quantity: 10 }],
        } as any,
        orderId: "ord_08b_pj_1",
        source: "test_08b",
      });
      assert.equal(newOrderTgDup.status, "skipped");
      assert.equal(newOrderTgDup.code, "TELEGRAM_DUPLICATE_SUPPRESSED");

      const tgSentAfterOrder = sentTelegramPayloads.filter((p) => p.method === "sendMessage");
      assert.equal(tgSentAfterOrder.length, tgCountBeforeOrder + 1, "Deduplicação deve impedir envio duplicado");
      const lastOrderMsg = tgSentAfterOrder[tgSentAfterOrder.length - 1].text || "";
      assert.ok(
        lastOrderMsg.includes("https://admin.byjuliaaleixo.online/pedidos/PED-08B-PJ1"),
        "Notificação de novo pedido deve apontar para admin.byjuliaaleixo.online"
      );

      // List & resend Telegram logs
      const logs = await listTelegramLogs(10);
      assert.ok(logs.length >= 2, "Histórico de logs Telegram deve estar persistido");
      const resent = await resendTelegramLog(logs[0].id);
      assert.equal(resent.ok, true, "Reenvio de log Telegram deve funcionar");

      console.log(`  ✔ [${mode}] Telegram (preferências, conexão, deduplicação, logs, reenvio e admin subdomain)`);

      // ======================================================================
      // 2. EMAIL (RESEND) & WHATSAPP SERVICES (BACKEND CREDENTIALS ONLY)
      // ======================================================================
      await activeDb.collection("customers").doc("cust_08b_pf").set({
        name: "Maria Clara Silva",
        cpfCnpj: "52998224725",
        email: "maria.clara@example.com",
        phone: "11999998888",
        companyId: "madrinha",
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const emailCpf = mode === "firebase" ? "52998224725" : "11144477735";
      const waCpf = mode === "firebase" ? "39053344705" : "71428793860";
      const emailCustomerId = `cust_08b_pf_${mode}`;
      const waCustomerId = `cust_08b_wa_${mode}`;
      const testEmail = mode === "firebase" ? "maria.clara@example.com" : "maria.pg@example.com";
      const testPhone = mode === "firebase" ? "11999998888" : "11988887777";
      const emailReqIp = mode === "firebase" ? "198.51.100.10" : "198.51.100.30";
      const waReqIp = mode === "firebase" ? "198.51.100.20" : "198.51.100.40";
      const emailChallenge = await createOwnershipVerificationChallenge({
        req: { ip: emailReqIp, headers: {} } as any,
        cpfCnpj: emailCpf,
        matchedCustomerId: emailCustomerId,
        matchedCustomerName: "Maria Clara Silva",
        maskedCustomerName: "M*** S***",
        channel: "email",
        registeredEmails: [testEmail],
        registeredPhones: [testPhone],
      });
      if (emailChallenge.ok === false) throw new Error(`emailChallenge failed (${emailChallenge.statusCode}): ${emailChallenge.error}`);
      assert.equal(emailChallenge.deliveryMode, "direct_email");
      assert.equal(sentEmails.length, 1);
      assert.equal(sentEmails[0].toEmail, testEmail);

      // Verify raw code is NOT persisted in clear text
      const storedChallengeSnap = await activeDb
        .collection("pending_ownership_challenges")
        .doc(emailChallenge.challengeId)
        .get();
      assert.equal(storedChallengeSnap.exists, true);
      const storedChallengeData = storedChallengeSnap.data() || {};
      assert.equal(
        JSON.stringify(storedChallengeData).includes(sentEmails[0].code),
        false,
        "Código de verificação nunca deve ser salvo em texto claro no banco"
      );

      const verifiedEmailChallenge = await verifyOwnershipChallengeCode({
        req: { ip: emailReqIp, headers: {} } as any,
        challengeId: emailChallenge.challengeId,
        code: sentEmails[0].code,
        cpfCnpj: emailCpf,
      });
      if (verifiedEmailChallenge.ok === false) throw new Error(`verifyEmailChallenge failed (${verifiedEmailChallenge.statusCode}): ${verifiedEmailChallenge.error}`);
      assert.ok(
        verifiedEmailChallenge.ownershipVerificationToken,
        "Token assinado deve ser emitido após confirmação por e-mail"
      );

      const waChallenge = await createOwnershipVerificationChallenge({
        req: { ip: waReqIp, headers: {} } as any,
        cpfCnpj: waCpf,
        matchedCustomerId: waCustomerId,
        matchedCustomerName: "João Pedro Souza",
        maskedCustomerName: "J*** S***",
        channel: "whatsapp",
        registeredEmails: [],
        registeredPhones: [testPhone],
      });
      if (waChallenge.ok === false) throw new Error(`waChallenge failed (${waChallenge.statusCode}): ${waChallenge.error}`);
      assert.equal(waChallenge.deliveryMode, "direct_whatsapp");
      assert.equal(sentWhatsapps.length, 1);
      assert.equal(sentWhatsapps[0].e164Phone, `55${testPhone}`);

      // WhatsApp domain helper check
      const waNormalized = normalizeWhatsappLinkDigits("11999998888");
      assert.equal(waNormalized, "5511999998888");
      const waUrl = buildWhatsappUrl("11999998888", "Pedido #PED-08B-WA1 — Maria Clara Silva — R$ 150,00");
      assert.ok(waUrl.startsWith("https://wa.me/5511999998888?text="), "Link WhatsApp deve preservar formato oficial");

      console.log(`  ✔ [${mode}] E-mail (Resend) e WhatsApp (credenciais backend-only, desafio e links)`);

      // ======================================================================
      // 3. MERCADO PAGO — PIX INDIVIDUAL, ESTÁTICO, REGRAS, WEBHOOKS, ESTOQUE & LISTA DE PRESENTES
      // ======================================================================
      // Seed tracked raw material (insumo) + product with BOM recipe
      await activeDb.collection("insumos").doc("ins_08b_caneca").set({
        id: "ins_08b_caneca",
        code: "INS-CAN-08B",
        name: "Caneca Branca Resina AAA",
        unit: "un",
        quantity: 10,
        reservedQuantity: 0,
        minQuantity: 2,
        cost: 12.5,
        companyId: "madrinha",
        active: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await activeDb.collection("products").doc("prod_08b_stock").set({
        code: "CAN-08B",
        product_name: "Caneca Presente Luxo",
        productName: "Caneca Presente Luxo",
        type: "fabricado",
        retail_price: 150,
        stock: 10,
        reservedStock: 0,
        trackStock: true,
        active: true,
        companyId: "madrinha",
        insumos: [{ insumoId: "ins_08b_caneca", quantity: 1, unit: "un" }],
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      // Seed Gift List linked to the order
      await activeDb.collection("giftLists").doc("CASAMENTO08B").set({
        code: "CASAMENTO08B",
        listName: "Chá de Casa Nova — Julia & Pedro",
        hostName: "Julia & Pedro",
        eventType: "Casamento",
        eventDate: "2026-10-20",
        status: "active",
        companyId: "madrinha",
        items: [
          {
            id: "gift_item_08b_1",
            productId: "prod_08b_stock",
            product_name: "Caneca Presente Luxo",
            price: 150,
            quantity: 1,
            status: "reservado",
            reservedBy: "Maria Clara Silva",
          },
        ],
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      // Seed primary order (full payment + gift list item + stock item)
      const checkoutTokenPlain = "chk_08b_secret_token_valid_1234567890abcdef";
      const checkoutTokenHash = crypto.createHash("sha256").update(checkoutTokenPlain).digest("hex");

      await activeDb.collection("orders").doc("ord_08b_main").set({
        code: "PED-08B-100",
        companyId: "madrinha",
        customerId: "cust_08b_pf",
        customerName: "Maria Clara Silva",
        customerEmail: "maria.clara@example.com",
        customerPhone: "11999998888",
        customerCpfCnpj: "52998224725",
        customerType: "PF",
        status: "waiting_payment",
        paymentStatus: "pending",
        paymentMethod: "pix",
        total: 150,
        subtotal: 150,
        paidAmount: 0,
        remainingAmount: 150,
        giftListCode: "CASAMENTO08B",
        checkoutAccessTokenHash: checkoutTokenHash,
        items: [
          {
            id: "prod_08b_stock",
            product_id: "prod_08b_stock",
            product_name: "Caneca Presente Luxo",
            quantity: 2,
            retail_price: 75,
            current_price: 75,
            giftListCode: "CASAMENTO08B",
            giftListItemId: "gift_item_08b_1",
          },
        ],
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      // 3a) Commercial rule: reject new "signal" preference requests
      const signalReject = await reqJson(server.baseUrl, "POST", "/api/payment/create-preference", {
        headers: adminHeaders,
        body: { orderId: "ord_08b_main", paymentModality: "signal" },
      });
      assert.equal(signalReject.status, 400, "Nova cobrança de sinal deve ser rejeitada pela regra comercial vigente");

      // 3b) Create individual PIX charge & verify reuse on second call
      const pixCreate1 = await reqJson(server.baseUrl, "POST", "/api/payment/order-pix", {
        headers: adminHeaders,
        body: { orderId: "ord_08b_main" },
      });
      assert.equal(pixCreate1.status, 200);
      assert.equal(pixCreate1.json.available, true);
      assert.equal(pixCreate1.json.reused, false);
      assert.equal(pixCreate1.json.amount, 150);
      assert.equal(isValidPixEmvPayload(pixCreate1.json.qrCode), true);
      const activePixPaymentId = String(pixCreate1.json.paymentId);

      const pixCreate2 = await reqJson(server.baseUrl, "POST", "/api/payment/order-pix", {
        headers: adminHeaders,
        body: { orderId: "ord_08b_main" },
      });
      assert.equal(pixCreate2.status, 200);
      assert.equal(pixCreate2.json.reused, true, "Segunda chamada deve reaproveitar o PIX válido sem duplicar cobrança");
      assert.equal(pixCreate2.json.paymentId, activePixPaymentId);

      // 3c) Webhook rejects invalid HMAC signature (HTTP 401)
      const invalidSigRes = await reqJson(server.baseUrl, "POST", "/api/payment/webhook", {
        headers: {
          "x-signature": "ts=1700000000,v1=deadbeef00000000000000000000000000000000000000000000000000000000",
          "x-request-id": "req-invalid-1",
        },
        body: { type: "payment", data: { id: activePixPaymentId } },
      });
      assert.equal(invalidSigRes.status, 401, "Webhook com assinatura HMAC inválida deve ser rejeitado (401)");

      // 3d) Expired PIX notification updates status without marking order paid
      const expiredPixId = "888001";
      simulatedMpPayments.set(expiredPixId, {
        id: expiredPixId,
        status: "cancelled",
        status_detail: "expired",
        transaction_amount: 150,
        currency_id: "BRL",
        collector_id: 998877665,
        external_reference: "PED-08B-100",
        date_of_expiration: new Date(Date.now() - 60_000).toISOString(),
        metadata: { orderId: "ord_08b_main" },
      });
      const tsExp = Math.floor(Date.now() / 1000);
      const expRes = await reqJson(server.baseUrl, "POST", "/api/payment/webhook", {
        headers: {
          "x-request-id": "req-expired-1",
          "x-signature": signMpWebhook(process.env.MERCADOPAGO_WEBHOOK_SECRET!, expiredPixId, "req-expired-1", tsExp),
        },
        body: { type: "payment", data: { id: expiredPixId } },
      });
      assert.equal(expRes.status, 200);
      assert.equal(expRes.json.status, "expired");

      // 3e) Collector mismatch (wrong receiving account) -> divergent reconciliation pending, NOT paid
      const badCollectorId = "888002";
      simulatedMpPayments.set(badCollectorId, {
        id: badCollectorId,
        status: "approved",
        status_detail: "accredited",
        transaction_amount: 150,
        currency_id: "BRL",
        collector_id: 111111111, // WRONG RECEIVING ACCOUNT
        external_reference: "PED-08B-100",
        metadata: { orderId: "ord_08b_main" },
      });
      const tsCol = Math.floor(Date.now() / 1000);
      const badColRes = await reqJson(server.baseUrl, "POST", "/api/payment/webhook", {
        headers: {
          "x-request-id": "req-collector-1",
          "x-signature": signMpWebhook(process.env.MERCADOPAGO_WEBHOOK_SECRET!, badCollectorId, "req-collector-1", tsCol),
        },
        body: { type: "payment", data: { id: badCollectorId } },
      });
      assert.equal(badColRes.status, 200);
      assert.equal(badColRes.json.pendingReconciliation, true);
      assert.equal(badColRes.json.code, "collector_mismatch");

      // 3f) Divergent amount (underpaid R$ 100 instead of R$ 150) -> reconciliation pending, NOT paid
      const badAmtId = "888003";
      simulatedMpPayments.set(badAmtId, {
        id: badAmtId,
        status: "approved",
        status_detail: "accredited",
        transaction_amount: 100,
        currency_id: "BRL",
        collector_id: 998877665,
        external_reference: "PED-08B-100",
        metadata: { orderId: "ord_08b_main" },
      });
      const tsAmt = Math.floor(Date.now() / 1000);
      const badAmtRes = await reqJson(server.baseUrl, "POST", "/api/payment/webhook", {
        headers: {
          "x-request-id": "req-amount-1",
          "x-signature": signMpWebhook(process.env.MERCADOPAGO_WEBHOOK_SECRET!, badAmtId, "req-amount-1", tsAmt),
        },
        body: { type: "payment", data: { id: badAmtId } },
      });
      assert.equal(badAmtRes.status, 200);
      assert.equal(badAmtRes.json.pendingReconciliation, true);
      assert.equal(badAmtRes.json.code, "amount_mismatch");
      const recPendingSnap = await activeDb
        .collection("payment_reconciliation_pending")
        .doc(`mp_${badAmtId}`)
        .get();
      assert.equal(recPendingSnap.exists, true, "Pagamento divergente deve registrar pendência em payment_reconciliation_pending");

      // Confirm order is STILL unpaid before valid approval
      const orderBeforeApproval = (await activeDb.collection("orders").doc("ord_08b_main").get()).data();
      assert.notEqual(orderBeforeApproval?.paymentStatus, "paid");

      // 3g) Valid approved webhook -> updates order, finance, stock, gift list & sends Telegram with official admin link
      simulatedMpPayments.set(activePixPaymentId, {
        id: activePixPaymentId,
        status: "approved",
        status_detail: "accredited",
        transaction_amount: 150,
        currency_id: "BRL",
        collector_id: 998877665,
        external_reference: "PED-08B-100",
        metadata: { orderId: "ord_08b_main", payment_phase: "full" },
      });
      const tgBeforePaid = sentTelegramPayloads.filter((p) => p.method === "sendMessage").length;
      const tsOk = Math.floor(Date.now() / 1000);
      const okWebhook1 = await reqJson(server.baseUrl, "POST", "/api/payment/webhook", {
        headers: {
          "x-request-id": "req-ok-1",
          "x-signature": signMpWebhook(process.env.MERCADOPAGO_WEBHOOK_SECRET!, activePixPaymentId, "req-ok-1", tsOk),
        },
        body: { type: "payment", data: { id: activePixPaymentId } },
      });
      assert.equal(okWebhook1.status, 200);
      assert.equal(okWebhook1.json.success, true);
      assert.equal(okWebhook1.json.alreadyProcessed, false);

      // Allow non-blocking Telegram promise to settle
      await new Promise((r) => setTimeout(r, 80));

      // Verify order settled
      const orderAfterApproval = (await activeDb.collection("orders").doc("ord_08b_main").get()).data();
      assert.equal(orderAfterApproval?.paymentStatus, "paid");
      assert.equal(Number(orderAfterApproval?.paidAmount), 150);

      // Verify finance revenue created
      const financeSnap = await activeDb
        .collection("finance")
        .doc(`mp_${activePixPaymentId}_order_ord_08b_main`)
        .get();
      assert.equal(financeSnap.exists, true);
      assert.equal(Number(financeSnap.data()?.value), 150);

      // Verify stock reserved via reserveOrderStockTx (BOM insumo reservation + stockControl state)
      assert.equal(orderAfterApproval?.stockControl?.state, "reserved", "Pedido aprovado deve marcar stockControl.state='reserved'");
      const insumoSnapAfter = (await activeDb.collection("insumos").doc("ins_08b_caneca").get()).data();
      assert.equal(Number(insumoSnapAfter?.reservedQuantity || 0), 2, "Estoque deve reservar exatamente 2 unidades após aprovação");

      // Verify gift list item updated to "presenteado"
      const giftSnapAfter = (await activeDb.collection("giftLists").doc("CASAMENTO08B").get()).data();
      const giftItemAfter = (giftSnapAfter?.items || []).find((i: any) => i.id === "gift_item_08b_1");
      assert.equal(giftItemAfter?.status, "presenteado", "Item da lista de presentes deve mudar para 'presenteado'");
      assert.equal(giftItemAfter?.orderId, "ord_08b_main");

      // Verify Telegram payment_confirmed points to official admin subdomain
      const tgAfterPaid = sentTelegramPayloads.filter((p) => p.method === "sendMessage");
      assert.equal(tgAfterPaid.length, tgBeforePaid + 1);
      assert.ok(
        (tgAfterPaid[tgAfterPaid.length - 1].text || "").includes(
          "https://admin.byjuliaaleixo.online/pedidos/PED-08B-100"
        ),
        "Notificação Telegram de pagamento confirmado deve conter link do subdomínio oficial admin"
      );

      // 3h) Duplicate webhook delivery -> strict idempotency (no double credit, no double stock, no duplicate Telegram)
      const okWebhookDup = await reqJson(server.baseUrl, "POST", "/api/payment/webhook", {
        headers: {
          "x-request-id": "req-ok-dup",
          "x-signature": signMpWebhook(process.env.MERCADOPAGO_WEBHOOK_SECRET!, activePixPaymentId, "req-ok-dup", tsOk),
        },
        body: { type: "payment", data: { id: activePixPaymentId } },
      });
      assert.equal(okWebhookDup.status, 200);
      assert.equal(okWebhookDup.json.alreadyProcessed, true, "Entrega duplicada de webhook deve ser idempotente");
      await new Promise((r) => setTimeout(r, 50));
      const insumoSnapDup = (await activeDb.collection("insumos").doc("ins_08b_caneca").get()).data();
      assert.equal(Number(insumoSnapDup?.reservedQuantity || 0), 2, "Webhook duplicado não pode reservar estoque duas vezes");
      assert.equal(
        sentTelegramPayloads.filter((p) => p.method === "sendMessage").length,
        tgAfterPaid.length,
        "Webhook duplicado não pode reenviar notificação no Telegram"
      );

      // 3i) Legacy partial/remaining balance settlement flow
      await activeDb.collection("orders").doc("ord_08b_legacy").set({
        code: "PED-08B-LEG",
        companyId: "madrinha",
        customerId: "cust_08b_pf",
        customerName: "Maria Clara Silva",
        status: "waiting_remaining_payment",
        paymentStatus: "partial",
        paymentModality: "signal",
        signalRequired: true,
        signalAmount: 100,
        paidAmount: 100,
        remainingAmount: 100,
        total: 200,
        subtotal: 200,
        items: [{ id: "item_leg", product_name: "Kit Festa Legado", quantity: 1, retail_price: 200 }],
        createdAt: new Date("2025-06-01T12:00:00.000Z"),
        updatedAt: new Date(),
      });

      const remPixRes = await reqJson(server.baseUrl, "POST", "/api/payment/order-pix", {
        headers: adminHeaders,
        body: { orderId: "ord_08b_legacy" },
      });
      assert.equal(remPixRes.status, 200);
      assert.equal(remPixRes.json.available, true);
      assert.equal(remPixRes.json.amount, 100, "Saldo restante de pedido legado deve cobrar exatamente R$ 100,00");
      assert.equal(remPixRes.json.paymentPhase, "remaining");

      const remPayId = String(remPixRes.json.paymentId);
      simulatedMpPayments.set(remPayId, {
        id: remPayId,
        status: "approved",
        status_detail: "accredited",
        transaction_amount: 100,
        currency_id: "BRL",
        collector_id: 998877665,
        external_reference: "PED-08B-LEG__remaining",
        metadata: { orderId: "ord_08b_legacy", payment_phase: "remaining" },
      });
      const remPoll = await reqJson(server.baseUrl, "POST", "/api/payment/order-pix/status", {
        headers: adminHeaders,
        body: { orderId: "ord_08b_legacy" },
      });
      assert.equal(remPoll.status, 200);
      assert.equal(remPoll.json.pixStatus, "approved");
      assert.equal(remPoll.json.alreadyPaid, true);
      const legacyAfter = (await activeDb.collection("orders").doc("ord_08b_legacy").get()).data();
      assert.equal(legacyAfter?.paymentStatus, "paid");
      assert.equal(Number(legacyAfter?.paidAmount), 200);

      // 3j) Order status transition via admin API sends official admin subdomain URL
      const tgBeforeCancel = sentTelegramPayloads.filter((p) => p.method === "sendMessage").length;
      const cancelRes = await reqJson(server.baseUrl, "POST", "/api/orders/ord_08b_legacy/update", {
        headers: adminHeaders,
        body: { updateData: { status: "delivered" } },
      });
      assert.equal(cancelRes.status, 200);
      await new Promise((r) => setTimeout(r, 80));
      const tgAfterDeliver = sentTelegramPayloads.filter((p) => p.method === "sendMessage");
      assert.equal(tgAfterDeliver.length, tgBeforeCancel + 1);
      assert.ok(
        (tgAfterDeliver[tgAfterDeliver.length - 1].text || "").includes(
          "https://admin.byjuliaaleixo.online/pedidos/PED-08B-LEG"
        ),
        "Alteração de status do pedido deve enviar link do subdomínio oficial admin"
      );

      console.log(`  ✔ [${mode}] Mercado Pago (PIX individual/reuso, saldo restante legado, HMAC, collector_id, divergente, expirado, idempotência, estoque e lista de presentes)`);

      // ======================================================================
      // 4. TRACKABLE LINKS — REDIRECT, METRICS, DAILY DEDUP, ANONYMIZATION & CURSOR PAGINATION
      // ======================================================================
      const createLink1 = await reqJson(server.baseUrl, "POST", "/api/admin/links", {
        headers: adminHeaders,
        body: {
          name: "Cartão NFC Balcão",
          code: "nfc-balcao-08b",
          destinationUrl: "https://www.byjuliaaleixo.online/catalogo?utm_source=nfc",
          campaign: "balcao_2026",
          channelHint: "nfc",
          active: true,
        },
      });
      assert.equal(createLink1.status, 201);
      const link1Code = String(createLink1.json.link.code || "");
      assert.ok(/^[A-Za-z0-9_-]{4,32}$/.test(link1Code), `Código de link rastreável inválido: ${link1Code}`);

      // Open redirect protection
      const evilLink = await reqJson(server.baseUrl, "POST", "/api/admin/links", {
        headers: adminHeaders,
        body: {
          name: "Evil Redirect",
          code: "evil-08b",
          destinationUrl: "https://evil-phishing.example/steal",
          active: true,
        },
      });
      assert.equal(evilLink.status, 400, "Domínio externo não autorizado deve ser bloqueado");

      // Create 2 extra links for cursor pagination check
      await reqJson(server.baseUrl, "POST", "/api/admin/links", {
        headers: adminHeaders,
        body: {
          name: "QR Code Caixa",
          destinationUrl: "https://www.byjuliaaleixo.online/listadepresentes",
          campaign: "embalagem_2026",
          channelHint: "qrcode",
          active: true,
        },
      });
      await reqJson(server.baseUrl, "POST", "/api/admin/links", {
        headers: adminHeaders,
        body: {
          name: "Bio Instagram",
          destinationUrl: "https://www.byjuliaaleixo.online/",
          campaign: "social_2026",
          channelHint: "instagram",
          active: true,
        },
      });

      // Visit 1 — Visitor A
      const redir1 = await reqJson(server.baseUrl, "GET", `/r/${link1Code}`, {
        headers: {
          "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1",
          "x-forwarded-for": "203.0.113.42",
          referer: "https://www.instagram.com/madrinhapersonalizados",
        },
      });
      assert.equal(redir1.status, 302);
      assert.equal(
        redir1.headers.get("location"),
        "https://www.byjuliaaleixo.online/catalogo?utm_source=nfc"
      );

      // Visit 2a — Rapid double-tap from same Visitor A within anti-flood window (5s) -> suppressed
      const redir2Flood = await reqJson(server.baseUrl, "GET", `/r/${link1Code}`, {
        headers: {
          "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1",
          "x-forwarded-for": "203.0.113.42",
        },
      });
      assert.equal(redir2Flood.status, 302);

      // Wait for the 5s anti-flood guard to expire, then repeat Visitor A same day -> totalClicks=2, uniqueVisitorsEstimate=1
      await new Promise((resolve) => setTimeout(resolve, 5150));
      const redir2 = await reqJson(server.baseUrl, "GET", `/r/${link1Code}`, {
        headers: {
          "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1",
          "x-forwarded-for": "203.0.113.42",
        },
      });
      assert.equal(redir2.status, 302);

      // Visit 3 — Visitor B -> totalClicks=3, uniqueVisitorsEstimate=2
      const redir3 = await reqJson(server.baseUrl, "GET", `/r/${link1Code}`, {
        headers: {
          "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0",
          "x-forwarded-for": "198.51.100.77",
        },
      });
      assert.equal(redir3.status, 302);

      // Visit 4 — Bot/Prefetch -> redirects 302 but does NOT increment metrics
      const redirBot = await reqJson(server.baseUrl, "GET", `/r/${link1Code}`, {
        headers: {
          "user-agent": "Googlebot/2.1 (+http://www.google.com/bot.html)",
          "x-forwarded-for": "66.249.66.1",
        },
      });
      assert.equal(redirBot.status, 302);

      const eventsRes = await reqJson(server.baseUrl, "GET", `/api/admin/links/${link1Code}/events`, {
        headers: adminHeaders,
      });
      assert.equal(eventsRes.status, 200);
      assert.equal(eventsRes.json.link.totalClicks, 3, "Bot não deve incrementar totalClicks");
      assert.equal(
        eventsRes.json.link.uniqueVisitorsEstimate,
        2,
        "Visitante repetido no mesmo dia não pode inflar uniqueVisitorsEstimate"
      );
      assert.ok(eventsRes.json.link.lastAccessedAt, "lastAccessedAt deve ser atualizado");
      assert.equal(eventsRes.json.events.length, 3);
      const serializedEvents = JSON.stringify(eventsRes.json.events);
      assert.equal(serializedEvents.includes("203.0.113.42"), false, "IP bruto nunca pode ser salvo no histórico");
      assert.equal(serializedEvents.includes("198.51.100.77"), false, "IP bruto nunca pode ser salvo no histórico");

      // Cursor pagination check (limit=2 -> nextCursor -> page 2 disjoint)
      const page1 = await reqJson(server.baseUrl, "GET", "/api/admin/links?limit=2", {
        headers: adminHeaders,
      });
      assert.equal(page1.status, 200);
      assert.equal(page1.json.links.length, 2);
      assert.ok(page1.json.nextCursor, "Paginação deve retornar nextCursor quando houver mais links");
      const page2 = await reqJson(
        server.baseUrl,
        "GET",
        `/api/admin/links?limit=2&cursor=${encodeURIComponent(page1.json.nextCursor)}`,
        { headers: adminHeaders }
      );
      assert.equal(page2.status, 200);
      assert.ok(page2.json.links.length >= 1, "Segunda página via cursor deve retornar registros restantes");
      const page1Codes = new Set(page1.json.links.map((l: any) => l.code));
      for (const l of page2.json.links) {
        assert.equal(page1Codes.has(l.code), false, "Paginação por cursor não pode repetir links da página anterior");
      }

      console.log(`  ✔ [${mode}] Links Rastreáveis (NFC/QR/campanha, redirect 302, anti-open-redirect, métricas, dedup diário, anonimização de IP e cursor pagination)`);

      // ======================================================================
      // 5. DOCUMENTS & PRINTING (THERMAL 58MM DYNAMIC HEIGHT, A4 QUOTE, A6 LABEL & PRODUCTION SHEET)
      // ======================================================================
      const settings: Partial<SiteSettings> = {
        store_name: "Madrinha dos Personalizados",
        store_cnpj: "41.234.567/0001-89",
        store_contact: "(11) 99999-8888",
        receipt_footer: "Feito com carinho — LA PALLYRA",
        pix_key: "financeiro@byjuliaaleixo.online",
        pix_thermal_qr_enabled: true,
        pix_thermal_qr_url:
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      } as any;

      const shortUnpaidOrder: Order = {
        id: "ord_doc_pf_short",
        code: "PED-08B-PF1",
        companyId: "madrinha",
        customerName: "Maria Clara Silva",
        customerType: "PF",
        customerCpfCnpj: "52998224725",
        customerPhone: "(11) 99999-8888",
        status: "waiting_payment",
        paymentStatus: "pending",
        paymentMethod: "pix",
        total: 150,
        subtotal: 150,
        paidAmount: 0,
        remainingAmount: 150,
        mpPixQrCode: VALID_TEST_PIX_EMV,
        mpPixStatus: "pending",
        mpPixExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
        customizationName: "Helena",
        customizationTheme: "Jardim Encantado",
        customizationColors: "Dourado e Azul Royal",
        items: [
          {
            id: "it1",
            product_name: "Caneca Porcelana Premium",
            quantity: 2,
            retail_price: 75,
            current_price: 75,
            addons: [{ id: "add1", name: "Caixa Presente Cartonada", price: 15, quantity: 1 }],
          },
        ],
        createdAt: new Date().toISOString(),
      } as any;

      const longPjOrder: Order = {
        id: "ord_doc_pj_long",
        code: "PED-08B-PJ9",
        companyId: "madrinha",
        customerName: "Prefeitura Municipal Exemplo LTDA",
        customerType: "PJ",
        customerCpfCnpj: "12345678000199",
        customerDepartment: "Secretaria Municipal de Educação",
        customerPhone: "(11) 3333-4444",
        status: "production",
        paymentStatus: "paid",
        paymentMethod: "mercadopago",
        total: 1280,
        subtotal: 1250,
        shippingCost: 30,
        paidAmount: 1280,
        remainingAmount: 0,
        customizationName: "Semana Pedagógica 2026",
        customizationTheme: "Institucional",
        customizationNotes: "Gravar brasão oficial em ambos os lados",
        items: Array.from({ length: 8 }, (_, idx) => ({
          id: `pj_it_${idx + 1}`,
          product_name: `Kit Institucional Personalizado Modelo ${idx + 1}`,
          quantity: 5,
          retail_price: 31.25,
          current_price: 31.25,
          customization: `Departamento Educação — Lote ${idx + 1}`,
        })),
        createdAt: new Date().toISOString(),
      } as any;

      // Persist PJ order + historical version to confirm dual-mode linkage
      await activeDb.collection("orders").doc(longPjOrder.id).set(longPjOrder as any);
      await activeDb.collection("orders").doc(longPjOrder.id).collection("versions").doc("v1").set({
        versionNumber: 1,
        author: "Admin 08B",
        comment: "Orçamento A4 emitido e vinculado ao registro histórico",
        total: longPjOrder.total,
        createdAt: new Date(),
      });
      const histVersions = await activeDb
        .collection("orders")
        .doc(longPjOrder.id)
        .collection("versions")
        .get();
      assert.equal(histVersions.size, 1, "Histórico de versões vinculado ao pedido deve persistir no modo ativo");

      // Static PIX eligibility + EMV CRC validation + dynamic thermal height helpers
      const staticPixEmvCheck = validateStaticPixEmvPayload(VALID_TEST_PIX_EMV);
      assert.equal(staticPixEmvCheck.ok, false, "CRC16 fictício deve ser rejeitado");
      const urlRejectedCheck = validateStaticPixEmvPayload("https://www.byjuliaaleixo.online/acompanhar/123");
      assert.equal(urlRejectedCheck.ok, false, "URL de acompanhamento não pode ser aceita como PIX estático");
      assert.equal(THERMAL_PAPER_WIDTH_MM, 58);
      assert.ok(computeThermalContinuousHeightMm(120) > computeThermalContinuousHeightMm(60));
      const unpaidStaticEligibility = shouldShowStaticPixOnThermalReceipt(shortUnpaidOrder, settings);
      const paidStaticEligibility = shouldShowStaticPixOnThermalReceipt(longPjOrder, settings);
      assert.equal(paidStaticEligibility.allowed, false, "Pedido quitado não deve exibir PIX pendente");
      assert.equal(unpaidStaticEligibility.allowed, true, "Pedido pendente com QR estático válido deve habilitar PIX no cupom 58mm");
      assert.ok(unpaidStaticEligibility.amountDue > 0);

      // 5a) Thermal 58 mm continuous roll (dynamic height)
      const thermalShort = await buildOrderThermalReceiptPDF(shortUnpaidOrder, settings);
      const thermalLong = await buildOrderThermalReceiptPDF(longPjOrder, settings);
      const shortBuf = Buffer.from(await thermalShort.blob.arrayBuffer());
      const longBuf = Buffer.from(await thermalLong.blob.arrayBuffer());

      assert.equal(shortBuf.subarray(0, 5).toString("ascii"), "%PDF-", "Cupom térmico curto deve gerar PDF válido");
      assert.equal(longBuf.subarray(0, 5).toString("ascii"), "%PDF-", "Cupom térmico longo deve gerar PDF válido");
      assert.equal(thermalShort.pageCount, 1, "Bobina contínua 58mm deve manter 1 página contínua sem quebra forçada");
      assert.equal(thermalLong.pageCount, 1, "Bobina contínua 58mm longa deve manter 1 página contínua sem quebra forçada");
      assert.equal(Math.round(thermalShort.doc.internal.pageSize.getWidth()), 58, "Largura térmica deve ser exatamente 58 mm");
      assert.ok(
        thermalLong.heightMm > thermalShort.heightMm,
        `Altura dinâmica do cupom 58mm deve crescer com o conteúdo (${thermalLong.heightMm}mm > ${thermalShort.heightMm}mm)`
      );

      // 5b) A4 Budget / Quote PDF (PJ with CNPJ + Department + Personalizations)
      const quoteA4 = await buildOrderQuotePDF(longPjOrder, settings, {
        id: "cust_pj_doc",
        name: "Prefeitura Municipal Exemplo LTDA",
        customerType: "PJ",
        cpfCnpj: "12345678000199",
        department: "Secretaria Municipal de Educação",
      } as any);
      const quoteBuf = Buffer.from(await quoteA4.blob.arrayBuffer());
      assert.equal(quoteBuf.subarray(0, 5).toString("ascii"), "%PDF-", "Orçamento A4 deve gerar PDF válido");
      assert.equal(Math.round(quoteA4.doc.internal.pageSize.getWidth()), 210, "Orçamento deve ter largura A4 (210mm)");
      assert.equal(Math.round(quoteA4.doc.internal.pageSize.getHeight()), 297, "Orçamento deve ter altura A4 (297mm)");

      // 5c) A6 Label PDF (105 × 148 mm)
      const labelA6 = await buildOrderLabelPDF(longPjOrder, settings);
      const labelBuf = Buffer.from(await labelA6.blob.arrayBuffer());
      assert.equal(labelBuf.subarray(0, 5).toString("ascii"), "%PDF-", "Etiqueta A6 deve gerar PDF válido");
      assert.equal(Math.round(labelA6.doc.internal.pageSize.getWidth()), 105, "Etiqueta deve ter largura A6 (105mm)");
      assert.equal(Math.round(labelA6.doc.internal.pageSize.getHeight()), 148, "Etiqueta deve ter altura A6 (148mm)");

      // 5d) Production / Active Orders Verification A6 Batch PDF
      const prodSheet = await buildActiveOrdersVerificationPDF([shortUnpaidOrder, longPjOrder], "madrinha", settings);
      const prodBuf = Buffer.from(await prodSheet.blob.arrayBuffer());
      assert.equal(prodBuf.subarray(0, 5).toString("ascii"), "%PDF-", "Ficha de produção/conferência deve gerar PDF válido");
      assert.ok(prodSheet.pageCount >= 2, "Lote de 2 pedidos deve gerar pelo menos 2 páginas A6");

      console.log(
        `  ✔ [${mode}] Documentos & Impressão (58mm dinâmico ${Math.round(thermalShort.heightMm)}mm→${Math.round(thermalLong.heightMm)}mm, A4 210×297mm, A6 105×148mm, ficha produção e histórico)`
      );
    } finally {
      await server.close();
    }
  } finally {
    configureMercadoPagoForTests(null);
    configureTelegramTransportForTests(null);
    configureOwnershipDeliveryForTests(null);
    configureAuthServiceForTests(null);
    configureSecurityStoreForTests(null);
    resetActiveDataSourceForTesting();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (pglite) await pglite.close();
  }
}

async function main() {
  // Verify default DATA_SOURCE_MODE remains firebase
  const defaultMode = getActiveDataSourceMode();
  assert.equal(defaultMode, "firebase", `DATA_SOURCE_MODE padrão deve permanecer 'firebase', encontrado '${defaultMode}'`);
  console.log(`✔ Invariante preservado: DATA_SOURCE_MODE padrão = "${defaultMode}"`);

  await runModeSuite("firebase");
  await runModeSuite("postgres");

  console.log(`\n✅ ETAPA 08B — TODOS OS TESTES DUAL-MODE (FIREBASE + POSTGRESQL) PASSARAM COM 0 CHAMADAS EXTERNAS REAIS!`);
}

main().catch((err) => {
  console.error("\n❌ Falha na suíte Etapa 08B:", err);
  process.exit(1);
});
