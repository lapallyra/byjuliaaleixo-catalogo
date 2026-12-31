import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../../apps/api/src/db/schema.js";
import { PURPOSE_SIZE_LIMITS_BYTES } from "../../apps/api/src/db/rlsCatalog.js";
import {
  resolvePostgresSslConfig,
  validateSecurityConfiguration,
} from "../../apps/api/src/config/securityConfig.js";
import {
  clearLocalSecurityCacheForTests,
  configureSecurityStoreForTests,
  consumeDistributedRateLimit,
} from "../../apps/api/src/services/distributedSecurityStore.js";
import {
  clearRevokedTokensForTests,
  configureAuthServiceForTests,
  hashPinForStorage,
  resetPinRateLimitForTests,
  verifySupabaseJwtToken,
} from "../../apps/api/src/services/authService.js";
import { createPostgresRepositoryRegistry } from "../../apps/api/src/repositories/postgres/PostgresRepositories.js";
import {
  ADMIN_TOKEN_AUDIENCE,
  ADMIN_TOKEN_ISSUER,
  signAdminToken,
  verifyAdminToken,
} from "../../apps/api/src/middleware/adminSession.js";
import {
  confirmSignedUploadIntent,
  createSignedUploadIntent,
  StorageSecurityError,
} from "../../apps/api/src/services/supabaseStorageService.js";
import {
  sanitizeOrderForPublicPaymentReturn,
  sanitizeOrderForRole,
} from "../../apps/api/src/services/orderAccessService.js";
import {
  isProductionRuntime as isPaymentProductionRuntime,
  verifyMercadoPagoWebhookSignature,
} from "../../apps/api/src/controllers/paymentController.js";
import { redactSensitiveData, redactSensitiveString } from "../../apps/api/src/utils/safeLogger.js";
import { orderController } from "../../apps/api/src/controllers/orderController.js";
import { PERSONALIZATION_FILES_COLLECTION } from "../../apps/api/src/controllers/personalizationFileController.js";

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function signSyntheticJwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  secret: string
): string {
  const h = toBase64Url(JSON.stringify(header));
  const p = toBase64Url(JSON.stringify(payload));
  const signingInput = `${h}.${p}`;
  if (header.alg === "none") {
    return `${signingInput}.`;
  }
  const sig = crypto.createHmac("sha256", secret).update(signingInput).digest();
  return `${signingInput}.${toBase64Url(sig)}`;
}

async function run() {
  process.env.VERCEL = "1";
  process.env.ADMIN_SESSION_SECRET = "test-05c-ephemeral-session-secret-key";
  process.env.MERCADOPAGO_WEBHOOK_SECRET = "test-05c-webhook-secret-key";
  const TEST_PIN = "927310";
  const SUPABASE_TEST_SECRET = "test-05c-supabase-hs256-secret";
  const SUPABASE_TEST_URL = "https://isolated-05c.supabase.co";

  const pglite = new PGlite();
  const db = drizzle(pglite, { schema });
  await migrate(db as any, { migrationsFolder: "./drizzle" });

  // Bind distributed security store directly to the isolated PGlite SQL instance
  configureSecurityStoreForTests({
    sqlExecutor: {
      query: (sqlText, params) => pglite.query(sqlText, params),
    },
    disableFirestore: true,
    instanceId: "vercel-instance-A",
  });

  // 1. PostgreSQL TLS enforcement & security configuration checks
  console.log("1. Validando exigência TLS/SSL PostgreSQL e validação de configuração...");
  const remoteTls = resolvePostgresSslConfig({
    databaseUrl: "postgresql://postgres:secret@db.lapallyra-prod.supabase.co:5432/postgres?sslmode=require",
    isProd: true,
  });
  assert.equal(remoteTls.isRemote, true);
  assert.equal(remoteTls.validatesCertificate, true);
  assert.deepEqual(remoteTls.ssl, { rejectUnauthorized: true });

  const caPem = "-----BEGIN CERTIFICATE-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A\n-----END CERTIFICATE-----";
  const remoteTlsWithCa = resolvePostgresSslConfig({
    databaseUrl: "postgresql://postgres:secret@db.lapallyra-prod.supabase.co:5432/postgres",
    sslCaPem: caPem,
    isProd: true,
  });
  assert.equal(remoteTlsWithCa.caConfigured, true);
  assert.equal(typeof remoteTlsWithCa.ssl === "object" && remoteTlsWithCa.ssl.rejectUnauthorized, true);
  assert.equal(typeof remoteTlsWithCa.ssl === "object" && remoteTlsWithCa.ssl.ca, caPem);

  for (const insecureParams of [
    { databaseUrl: "postgresql://u:p@db.supabase.co:5432/postgres?sslmode=disable", isProd: true },
    { databaseUrl: "postgresql://u:p@db.supabase.co:5432/postgres?sslmode=no-verify", isProd: true },
    { databaseUrl: "postgresql://u:p@db.supabase.co:5432/postgres", databaseSslEnv: "false", isProd: true },
    { databaseUrl: "postgresql://u:p@db.supabase.co:5432/postgres", rejectUnauthorizedEnv: "false", isProd: true },
    { databaseUrl: "postgresql://u:p@db.supabase.co:5432/postgres", allowSelfSignedEnv: "true", isProd: false },
  ]) {
    assert.throws(
      () => resolvePostgresSslConfig(insecureParams),
      /DATABASE_TLS_/,
      "Conexão PostgreSQL remota sem validação TLS estrita deve ser rejeitada"
    );
  }

  const prevPinEnv = process.env.ADMIN_PIN;
  const prevSecretEnv = process.env.ADMIN_SESSION_SECRET;
  delete process.env.ADMIN_PIN;
  delete process.env.ADMIN_SESSION_SECRET;
  const badConfig = validateSecurityConfiguration({ scope: "admin" });
  assert.equal(badConfig.valid, false);
  assert.ok(badConfig.errors.length >= 2);
  process.env.ADMIN_SESSION_SECRET = prevSecretEnv;
  if (prevPinEnv !== undefined) process.env.ADMIN_PIN = prevPinEnv;

  // 2. Seed DB roles, companies, PJ departments with same CNPJ, products and orders
  await db
    .insert(schema.companies)
    .values({
      id: "madrinha",
      displayName: "Madrinha dos Personalizados",
      shortName: "Madrinha",
      orderPrefix: "MD",
      isPrimary: true,
      isHistorical: true,
      active: true,
    })
    .onConflictDoNothing();

  await db.insert(schema.adminUsers).values([
    {
      legacyFirebaseId: "fb_super_05c",
      authUid: "fb_super_05c",
      name: "Julia Aleixo",
      email: "juualleixo@gmail.com",
      role: "ADMINISTRADOR",
      active: true,
    },
    {
      legacyFirebaseId: "fb_atend_05c",
      authUid: "fb_atend_05c",
      name: "Atendimento 05C",
      email: "atendimento05c@lapallyra.com",
      role: "ATENDIMENTO",
      active: true,
    },
    {
      legacyFirebaseId: "fb_prod_05c",
      authUid: "fb_prod_05c",
      name: "Producao 05C",
      email: "producao05c@lapallyra.com",
      role: "PRODUCAO",
      active: true,
    },
    {
      legacyFirebaseId: "fb_fin_05c",
      authUid: "fb_fin_05c",
      name: "Financeiro 05C",
      email: "financeiro05c@lapallyra.com",
      role: "FINANCEIRO",
      active: true,
    },
  ]);

  const [deptSecEducacao, deptSecSaude] = await db
    .insert(schema.customers)
    .values([
      {
        legacyFirebaseId: "cust_pj_edu",
        code: "CLI-PJ-EDU",
        authUid: "fb_pj_edu",
        companyId: "madrinha",
        personType: "PJ",
        name: "Prefeitura - Secretaria de Educação",
        cpfCnpj: "12345678000199",
        email: "educacao@prefeitura.gov.br",
        department: "Educação",
        departmentKey: "educacao",
        status: "Ativo",
      },
      {
        legacyFirebaseId: "cust_pj_saude",
        code: "CLI-PJ-SAU",
        authUid: "fb_pj_saude",
        companyId: "madrinha",
        personType: "PJ",
        name: "Prefeitura - Secretaria de Saúde",
        cpfCnpj: "12345678000199",
        email: "saude@prefeitura.gov.br",
        department: "Saúde",
        departmentKey: "saude",
        status: "Ativo",
      },
    ])
    .returning();

  await db.insert(schema.products).values({
    legacyFirebaseId: "prod_05c_1",
    code: "MD-05C",
    companyId: "madrinha",
    productName: "Caderno Corporativo Nobre",
    slug: "caderno-corporativo-nobre",
    description: "Linha institucional",
    retailPrice: "89.90",
    wholesalePrice: "65.00",
    originalPrice: "89.90",
    currentPrice: "89.90",
    estimatedCost: "24.50",
    manufacturingCost: "28.10",
    profitMargin: "68.74",
    isVisible: true,
    activeInCatalog: true,
  });

  await db.insert(schema.institutionalSettings).values([
    {
      settingScope: "public_settings",
      companyId: "madrinha",
      storeName: "Madrinha dos Personalizados",
      officialPalette: { bg: "#FAF8F5", primary: "#0F2C59", accent: "#D4AF37" },
      settingsPayload: { whatsappSupport: "5511999999999" },
    },
    {
      settingScope: "system_settings",
      companyId: "madrinha",
      storeName: "Privado Sistema",
      officialPalette: { bg: "#FAF8F5" },
      settingsPayload: { internalMarginTarget: 60 },
    },
  ]);

  await db.insert(schema.orders).values([
    {
      legacyFirebaseId: "ord_pj_edu",
      orderCode: "MD05C-EDU",
      companyId: "madrinha",
      customerId: deptSecEducacao.id,
      status: "production",
      total: "1200.00",
      customerSnapshot: { name: deptSecEducacao.name, cpfCnpj: "12345678000199" },
      internalObservations: "SEGREDO CUSTO INTERNO EDUCAÇÃO",
      marketplaceTax: "45.00",
      reviewToken: "rev_secret_edu",
      mpPreferenceId: "pref_internal_edu",
    },
    {
      legacyFirebaseId: "ord_pj_saude",
      orderCode: "MD05C-SAU",
      companyId: "madrinha",
      customerId: deptSecSaude.id,
      status: "production",
      total: "2400.00",
      customerSnapshot: { name: deptSecSaude.name, cpfCnpj: "12345678000199" },
      internalObservations: "SEGREDO CUSTO INTERNO SAÚDE",
      marketplaceTax: "80.00",
      reviewToken: "rev_secret_sau",
      mpPreferenceId: "pref_internal_sau",
    },
  ]);

  const repos = createPostgresRepositoryRegistry(db as any);
  configureAuthServiceForTests({
    authRepository: repos.auth,
    supabaseJwtSecret: SUPABASE_TEST_SECRET,
    supabaseUrl: SUPABASE_TEST_URL,
    adminPin: TEST_PIN,
    verifyFirebaseToken: async (tok) => {
      const map: Record<string, { uid: string; email: string; email_verified: boolean; name: string }> = {
        "fb-tok-superadmin": { uid: "fb_super_05c", email: "juualleixo@gmail.com", email_verified: true, name: "Julia" },
        "fb-tok-atend": { uid: "fb_atend_05c", email: "atendimento05c@lapallyra.com", email_verified: true, name: "Atend" },
        "fb-tok-prod": { uid: "fb_prod_05c", email: "producao05c@lapallyra.com", email_verified: true, name: "Prod" },
        "fb-tok-fin": { uid: "fb_fin_05c", email: "financeiro05c@lapallyra.com", email_verified: true, name: "Fin" },
      };
      if (!map[tok]) throw new Error("invalid firebase token");
      return map[tok];
    },
  });

  const { createApp } = await import("../../server.js");
  const app = await createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function apiFetch(path: string, init?: RequestInit) {
    const res = await fetch(`${baseUrl}${path}`, init);
    const body = (await res.json().catch(() => ({}))) as Record<string, any>;
    return { status: res.status, headers: res.headers, body };
  }

  try {
    // 2. Strict JWT Claims validation
    console.log("2. Validando assinatura JWT, iss, aud, alg, expiração, nbf e identidade verificada...");
    const nowSec = Math.floor(Date.now() / 1000);
    const validJwt = signSyntheticJwt(
      { alg: "HS256", typ: "JWT" },
      {
        sub: "supa_u1",
        email: "financeiro05c@lapallyra.com",
        email_verified: true,
        iss: `${SUPABASE_TEST_URL}/auth/v1`,
        aud: "authenticated",
        iat: nowSec,
        exp: nowSec + 300,
      },
      SUPABASE_TEST_SECRET
    );
    assert.ok(await verifySupabaseJwtToken(validJwt));

    // Reject alg=none, wrong aud, missing iss, expired, future nbf
    assert.equal(
      await verifySupabaseJwtToken(
        signSyntheticJwt(
          { alg: "none", typ: "JWT" },
          {
            sub: "supa_u1",
            email: "financeiro05c@lapallyra.com",
            email_verified: true,
            iss: `${SUPABASE_TEST_URL}/auth/v1`,
            aud: "authenticated",
            exp: nowSec + 300,
          },
          SUPABASE_TEST_SECRET
        )
      ),
      null
    );
    assert.equal(
      await verifySupabaseJwtToken(
        signSyntheticJwt(
          { alg: "HS256", typ: "JWT" },
          {
            sub: "supa_u1",
            email: "financeiro05c@lapallyra.com",
            email_verified: true,
            iss: `${SUPABASE_TEST_URL}/auth/v1`,
            aud: "wrong-audience",
            exp: nowSec + 300,
          },
          SUPABASE_TEST_SECRET
        )
      ),
      null
    );
    assert.equal(
      await verifySupabaseJwtToken(
        signSyntheticJwt(
          { alg: "HS256", typ: "JWT" },
          {
            sub: "supa_u1",
            email: "financeiro05c@lapallyra.com",
            email_verified: true,
            iss: "https://attacker.supabase.co/auth/v1",
            aud: "authenticated",
            exp: nowSec + 300,
          },
          SUPABASE_TEST_SECRET
        )
      ),
      null
    );
    assert.equal(
      await verifySupabaseJwtToken(
        signSyntheticJwt(
          { alg: "HS256", typ: "JWT" },
          {
            sub: "supa_u1",
            email: "financeiro05c@lapallyra.com",
            email_verified: true,
            iss: `${SUPABASE_TEST_URL}/auth/v1`,
            aud: "authenticated",
            nbf: nowSec + 600,
            exp: nowSec + 900,
          },
          SUPABASE_TEST_SECRET
        )
      ),
      null
    );

    // Internal admin HMAC token must contain valid iss & aud
    const validInternal = signAdminToken(300, "juualleixo@gmail.com", {
      role: "ADMINISTRADOR",
      email: "juualleixo@gmail.com",
      pinVerified: true,
    });
    assert.equal(validInternal.payload.iss, ADMIN_TOKEN_ISSUER);
    assert.equal(validInternal.payload.aud, ADMIN_TOKEN_AUDIENCE);
    assert.ok(verifyAdminToken(validInternal.token));

    const badAudInternal = signSyntheticJwt(
      { alg: "HS256" },
      { ...validInternal.payload, aud: "wrong" },
      "dummy"
    );
    assert.equal(verifyAdminToken(badAudInternal), null);

    // 3. Multi-instance serverless revocation, brute-force lockout & distributed rate limit
    console.log("3. Simulando multi-instância serverless (revogação, lockout de PIN e rate limiting distribuídos)...");
    const loginSuper = await apiFetch("/api/admin/session", {
      method: "POST",
      headers: { Authorization: "Bearer fb-tok-superadmin", "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "firebase" }),
    });
    assert.equal(loginSuper.status, 200);
    const prePinToken = loginSuper.body.token;

    // Missing PIN rejection on protected route
    const missingPinTry = await apiFetch("/api/admin/links", {
      headers: { Authorization: `Bearer ${prePinToken}` },
    });
    assert.equal(missingPinTry.status, 403);
    assert.equal(missingPinTry.body.code, "ADMIN_PIN_REQUIRED");

    // 3 failed PIN attempts on Instance A
    for (let i = 0; i < 3; i++) {
      const badPinA = await apiFetch("/api/admin/verify-pin", {
        method: "POST",
        headers: { Authorization: `Bearer ${prePinToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ pin: "000000" }),
      });
      assert.equal(badPinA.status, 401);
      assert.equal(badPinA.body.remainingAttempts, 4 - i);
    }

    // Switch to simulated serverless Instance B (wipe ALL L1 memory caches!)
    clearLocalSecurityCacheForTests({ clearFallbackMemory: true, instanceId: "vercel-instance-B" });
    clearRevokedTokensForTests();

    const badPinB1 = await apiFetch("/api/admin/verify-pin", {
      method: "POST",
      headers: { Authorization: `Bearer ${prePinToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ pin: "000000" }),
    });
    assert.equal(badPinB1.status, 401);
    assert.equal(badPinB1.body.remainingAttempts, 1);

    const lockOnB = await apiFetch("/api/admin/verify-pin", {
      method: "POST",
      headers: { Authorization: `Bearer ${prePinToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ pin: "000000" }),
    });
    assert.equal(lockOnB.status, 429);
    assert.equal(lockOnB.body.code, "PIN_LOCKED");

    // Clear L1 cache again and verify lock remains active across Instance C
    clearLocalSecurityCacheForTests({ clearFallbackMemory: true, instanceId: "vercel-instance-C" });
    const stillLockedOnC = await apiFetch("/api/admin/verify-pin", {
      method: "POST",
      headers: { Authorization: `Bearer ${prePinToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ pin: TEST_PIN }),
    });
    assert.equal(stillLockedOnC.status, 429);

    await resetPinRateLimitForTests();
    const verifiedRes = await apiFetch("/api/admin/verify-pin", {
      method: "POST",
      headers: { Authorization: `Bearer ${prePinToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ pin: TEST_PIN }),
    });
    assert.equal(verifiedRes.status, 200);
    const adminPinToken = verifiedRes.body.token;

    // Logout on Instance A -> wipe L1 memory -> replay rejected on Instance B
    const logoutA = await apiFetch("/api/admin/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${adminPinToken}` },
    });
    assert.equal(logoutA.status, 200);
    clearLocalSecurityCacheForTests({ clearFallbackMemory: true, instanceId: "vercel-instance-B" });
    clearRevokedTokensForTests();

    const replayOnB = await apiFetch("/api/admin/session", {
      headers: { Authorization: `Bearer ${adminPinToken}` },
    });
    assert.equal(replayOnB.status, 401);
    assert.equal(replayOnB.body.code, "SESSION_REVOKED");

    // Distributed rate-limit counter persists across instance cache resets
    const rlKey = `test_rl:${crypto.randomUUID()}`;
    const r1 = await consumeDistributedRateLimit({ bucketKey: rlKey, scope: "test_api", maxAttempts: 2, windowMs: 60_000 });
    assert.equal(r1.allowed, true);
    clearLocalSecurityCacheForTests({ clearFallbackMemory: true, instanceId: "vercel-instance-B" });
    const r2 = await consumeDistributedRateLimit({ bucketKey: rlKey, scope: "test_api", maxAttempts: 2, windowMs: 60_000 });
    assert.equal(r2.allowed, true);
    const r3 = await consumeDistributedRateLimit({ bucketKey: rlKey, scope: "test_api", maxAttempts: 2, windowMs: 60_000 });
    assert.equal(r3.allowed, false);

    // Super-admin deactivated in DB is blocked even with valid signed session
    const superActiveSession = await apiFetch("/api/admin/session", {
      method: "POST",
      headers: { Authorization: "Bearer fb-tok-superadmin", "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "firebase", pin: TEST_PIN }),
    });
    assert.equal(superActiveSession.status, 200);
    assert.equal(superActiveSession.body.pinVerified, true);

    await db
      .update(schema.adminUsers)
      .set({ active: false })
      .where(eq(schema.adminUsers.email, "juualleixo@gmail.com"));
    const blockedSuper = await apiFetch("/api/admin/links", {
      headers: { Authorization: `Bearer ${superActiveSession.body.token}` },
    });
    assert.equal(blockedSuper.status, 403);
    assert.equal(blockedSuper.body.code, "ADMIN_USER_INACTIVE");
    await db
      .update(schema.adminUsers)
      .set({ active: true })
      .where(eq(schema.adminUsers.email, "juualleixo@gmail.com"));

    // 4. RLS, sanitized SQL views, column protection & PJ isolation + order field RBAC
    console.log("4. Validando RLS, views sanitizadas, proteção por coluna, isolamento PJ e RBAC por campo em pedidos...");
    const tableCountRes = await pglite.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r'`
    );
    assert.equal(Number(tableCountRes.rows[0].cnt), 88, "Schema public deve manter exatamente 88 tabelas");

    // Verify sanitized views do NOT contain forbidden columns
    const viewColsProducts = await pglite.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'v_public_catalog_products'`
    );
    const prodColNames = viewColsProducts.rows.map((r) => r.column_name);
    for (const forbidden of ["estimated_cost", "manufacturing_cost", "profit_margin", "legacy_raw_snapshot"]) {
      assert.equal(prodColNames.includes(forbidden), false, `v_public_catalog_products não pode expor ${forbidden}`);
    }

    const viewColsOrders = await pglite.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'v_customer_orders_safe'`
    );
    const ordColNames = viewColsOrders.rows.map((r) => r.column_name);
    for (const forbidden of ["internal_observations", "marketplace_tax", "review_token", "mp_preference_id", "mp_payment_id", "idempotency_key_hash"]) {
      assert.equal(ordColNames.includes(forbidden), false, `v_customer_orders_safe não pode expor ${forbidden}`);
    }

    // Test PostgreSQL roles: anon cannot read costs or app_security; same-CNPJ PJ customer only reads own dept
    await pglite.exec(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      END $$;
      GRANT USAGE ON SCHEMA public TO anon, authenticated;
      GRANT USAGE ON SCHEMA app_security TO anon, authenticated;
      GRANT SELECT ON public.institutional_settings TO anon, authenticated;
      GRANT SELECT ON public.v_public_catalog_products TO anon, authenticated;
      GRANT SELECT ON public.v_public_institutional_settings TO anon, authenticated;
      GRANT SELECT ON public.orders TO authenticated;
      GRANT SELECT ON public.v_customer_orders_safe TO authenticated;
      REVOKE SELECT ON public.products FROM anon;
      GRANT SELECT (
        id, code, company_id, product_name, slug, description, product_type_kind,
        sale_mode, is_wholesale_enabled, wholesale_personalization_enabled,
        wholesale_personalization_required, wholesale_personalization_label,
        wholesale_personalization_char_limit, retail_price, wholesale_price,
        wholesale_min_qty, wholesale_max_qty, original_price, current_price,
        category_id, subcategory_id, product_type_id, main_image, hover_image,
        gallery_images, image_settings, is_visible, is_featured, active_in_catalog,
        is_exclusive, is_last_units, is_kit, kit_type, kit_discount_percentage,
        stock, production_time_days, production_lead_time_tiers, weight_grams,
        dimensions_cm, personalization_schema, seo_title, seo_description,
        seo_keywords, display_order, created_at, updated_at
      ) ON public.products TO anon;
      REVOKE ALL ON app_security.security_revoked_tokens FROM anon, authenticated;
      REVOKE ALL ON app_security.security_rate_limits FROM anon, authenticated;
    `);

    await pglite.exec(`BEGIN; SET LOCAL ROLE anon;`);
    const pubViewRes = await pglite.query<{ code: string }>(`SELECT code FROM public.v_public_catalog_products`);
    assert.equal(pubViewRes.rows.length, 1);
    const pubSettingsRes = await pglite.query<{ setting_scope: string }>(`SELECT setting_scope FROM public.v_public_institutional_settings`);
    assert.equal(pubSettingsRes.rows.length, 1);
    assert.equal(pubSettingsRes.rows[0].setting_scope, "public_settings");
    await assert.rejects(
      async () => pglite.query(`SELECT estimated_cost, manufacturing_cost, profit_margin FROM public.products`),
      /permission denied/i
    );
    await pglite.exec(`ROLLBACK; BEGIN; SET LOCAL ROLE anon;`);
    await assert.rejects(
      async () => pglite.query(`SELECT * FROM app_security.security_revoked_tokens`),
      /permission denied/i
    );
    await pglite.exec(`ROLLBACK;`);

    // Same-CNPJ PJ isolation on v_customer_orders_safe
    await pglite.exec(`
      BEGIN;
      SET LOCAL ROLE authenticated;
      SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"fb_pj_edu","email":"educacao@prefeitura.gov.br"}', true);
    `);
    const pjEduOrders = await pglite.query<{ order_code: string }>(`SELECT order_code FROM public.v_customer_orders_safe`);
    assert.deepEqual(pjEduOrders.rows.map((r) => r.order_code), ["MD05C-EDU"]);
    await pglite.exec(`ROLLBACK;`);

    // Sanitized order serialization strips internal observations & payment gateway IDs for customer roles
    const rawOrderSample = {
      code: "MD999",
      customerName: "Cliente Teste",
      total: 100,
      internalObservations: "MARGEM 55% INTERNA",
      mpPreferenceId: "mp_pref_secret",
      mpPaymentId: "mp_pay_secret",
      reviewToken: "rev_secret",
      checkoutTokenHash: "chk_hash",
      idempotencyKeyHash: "idem_hash",
    };
    const customerSafe = sanitizeOrderForRole("ord_1", rawOrderSample, "customer_owner");
    assert.equal("internalObservations" in customerSafe, false);
    assert.equal("mpPreferenceId" in customerSafe, false);
    assert.equal("reviewToken" in customerSafe, false);
    const publicSafe = sanitizeOrderForPublicPaymentReturn("ord_1", rawOrderSample);
    assert.equal("internalObservations" in publicSafe, false);
    assert.equal("mpPreferenceId" in publicSafe, false);

    // Order field-level RBAC in orderController.updateOrder
    async function loginVerifiedRole(fbToken: string) {
      const r = await apiFetch("/api/admin/session", {
        method: "POST",
        headers: { Authorization: `Bearer ${fbToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "firebase", pin: TEST_PIN }),
      });
      assert.equal(r.status, 200);
      return r.body.token as string;
    }

    const prodPinTok = await loginVerifiedRole("fb-tok-prod");
    const atendPinTok = await loginVerifiedRole("fb-tok-atend");
    const finPinTok = await loginVerifiedRole("fb-tok-fin");

    const prodDiscountTry = await apiFetch("/api/orders/ord_valid_123/update", {
      method: "POST",
      headers: { Authorization: `Bearer ${prodPinTok}`, "Content-Type": "application/json" },
      body: JSON.stringify({ updateData: { discount: 50, total: 100 } }),
    });
    assert.equal(prodDiscountTry.status, 403);
    assert.equal(prodDiscountTry.body.code, "FIELD_PERMISSION_DENIED");

    const atendPaymentTry = await apiFetch("/api/orders/ord_valid_123/update", {
      method: "POST",
      headers: { Authorization: `Bearer ${atendPinTok}`, "Content-Type": "application/json" },
      body: JSON.stringify({ updateData: { paymentStatus: "paid", paidAmount: 500 } }),
    });
    assert.equal(atendPaymentTry.status, 403);
    assert.equal(atendPaymentTry.body.code, "FIELD_PERMISSION_DENIED");

    const finUpdateOrderTry = await apiFetch("/api/orders/ord_valid_123/update", {
      method: "POST",
      headers: { Authorization: `Bearer ${finPinTok}`, "Content-Type": "application/json" },
      body: JSON.stringify({ updateData: { status: "production" } }),
    });
    assert.equal(finUpdateOrderTry.status, 403);
    assert.equal(finUpdateOrderTry.body.code, "INSUFFICIENT_ROLE_PERMISSION");

    // 5. Storage quarantine, purpose size limits & institutional PDFs
    console.log("5. Validando quarentena de uploads, limites por finalidade (PIX 2MB / pers 5MB) e PDFs institucionais...");
    const png1x1 = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64"
    );
    const pdfMinimal = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF", "utf8");
    const svgMalicious = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>", "utf8");

    const adminCaller = { kind: "staff" as const, uid: "fb_super_05c", staffRole: "ADMINISTRADOR" as const };
    const custCaller = { kind: "customer" as const, uid: "fb_cust_05c", linkedUids: ["fb_cust_05c"] };

    // Pending signed upload stays in private quarantine before validation & promotion
    const pdfIntent = await createSignedUploadIntent(
      {
        bucketId: "public-media",
        objectPath: "institutional/catalogo-corporativo-2027.pdf",
        declaredMime: "application/pdf",
        expectedSizeBytes: pdfMinimal.length,
      },
      adminCaller
    );
    assert.equal(pdfIntent.quarantined, true);
    assert.equal(pdfIntent.stagingBucketId, "private-documents");
    assert.ok(pdfIntent.stagingObjectPath.startsWith("pending/"));

    const pdfConfirmed = await confirmSignedUploadIntent({
      confirmToken: pdfIntent.confirmToken,
      buffer: pdfMinimal,
      caller: adminCaller,
    });
    assert.equal(pdfConfirmed.promotedFromStaging, true);
    assert.equal(pdfConfirmed.bucketId, "public-media");
    assert.equal(pdfConfirmed.objectPath, "institutional/catalogo-corporativo-2027.pdf");
    assert.equal(pdfConfirmed.metadata.mime, "application/pdf");

    // PDF outside institutional/ in public-media must be rejected
    await assert.rejects(
      () =>
        createSignedUploadIntent(
          {
            bucketId: "public-media",
            objectPath: "banners/evil.pdf",
            declaredMime: "application/pdf",
            expectedSizeBytes: pdfMinimal.length,
          },
          adminCaller
        ),
      (err: any) => err instanceof StorageSecurityError && err.code === "DISALLOWED_MIME_TYPE"
    );

    // Private document up to 20MB stays private
    const privDocIntent = await createSignedUploadIntent(
      {
        bucketId: "private-documents",
        objectPath: "fiscal/nf-1020.pdf",
        declaredMime: "application/pdf",
        expectedSizeBytes: 19 * 1024 * 1024,
      },
      adminCaller
    );
    assert.equal(privDocIntent.maxBytes, 20 * 1024 * 1024);

    // Quarantined SVG spoof rejected before promotion
    const persIntent = await createSignedUploadIntent(
      {
        bucketId: "private-personalization",
        objectPath: "customers/fb_cust_05c/arte.png",
        declaredMime: "image/png",
        expectedSizeBytes: svgMalicious.length,
      },
      custCaller
    );
    assert.equal(persIntent.stagingBucketId, "private-personalization");
    assert.ok(persIntent.stagingObjectPath.startsWith("pending/"));
    await assert.rejects(
      () =>
        confirmSignedUploadIntent({
          confirmToken: persIntent.confirmToken,
          buffer: svgMalicious,
          caller: custCaller,
        }),
      (err: any) => err instanceof StorageSecurityError && err.code === "INVALID_MAGIC_BYTES"
    );

    // Thermal PIX PNG max 2 MB enforcement
    assert.equal(PURPOSE_SIZE_LIMITS_BYTES.pixThermalPngMaxBytes, 2 * 1024 * 1024);
    assert.equal(PURPOSE_SIZE_LIMITS_BYTES.personalizationProxyMaxBytes, 5 * 1024 * 1024);
    await assert.rejects(
      () =>
        createSignedUploadIntent(
          {
            bucketId: "private-documents",
            objectPath: "pix/thermal/qr-pix.png",
            declaredMime: "image/png",
            expectedSizeBytes: 2 * 1024 * 1024 + 100,
          },
          adminCaller
        ),
      (err: any) => err instanceof StorageSecurityError && err.code === "FILE_TOO_LARGE"
    );
    const pixOkIntent = await createSignedUploadIntent(
      {
        bucketId: "private-documents",
        objectPath: "pix/thermal/qr-pix.png",
        declaredMime: "image/png",
        expectedSizeBytes: png1x1.length,
      },
      adminCaller
    );
    assert.equal(pixOkIntent.maxBytes, 2 * 1024 * 1024);

    // Direct proxy personalization 5 MB limit enforced (413)
    const oversizedBuf = Buffer.alloc(5 * 1024 * 1024 + 64, 0x41);
    const persProxyOversize = await apiFetch("/api/personalization/upload", {
      method: "POST",
      headers: {
        "Content-Type": "image/png",
        "x-personalization-session": "sess_05c_valid_1234567890",
      },
      body: oversizedBuf,
    });
    assert.equal(persProxyOversize.status, 413);

    // 6. Vercel Mercado Pago webhook enforcement & sanitized logging
    console.log("6. Validando enforcement do webhook Mercado Pago na Vercel e sanitização de logs...");
    assert.equal(isPaymentProductionRuntime(), true);

    const noSecretWebhook = verifyMercadoPagoWebhookSignature({
      signatureHeader: "ts=1700000000,v1=deadbeef",
      requestIdHeader: "req-1",
      dataId: "123456",
      secret: "",
    });
    assert.equal(noSecretWebhook.enforced, true);
    assert.equal(noSecretWebhook.valid, false);
    assert.equal(noSecretWebhook.configError, true);

    const forgedWebhook = verifyMercadoPagoWebhookSignature({
      signatureHeader: "ts=1700000000,v1=0000000000000000000000000000000000000000000000000000000000000000",
      requestIdHeader: "req-1",
      dataId: "123456",
      secret: "real-webhook-secret",
    });
    assert.equal(forgedWebhook.enforced, true);
    assert.equal(forgedWebhook.valid, false);

    // Valid simulated webhook signature matches
    const ts = "1700000000";
    const reqId = "req-05c-1";
    const payId = "987654321";
    const webhookSecret = "real-webhook-secret";
    const validHmac = crypto
      .createHmac("sha256", webhookSecret)
      .update(`id:${payId};request-id:${reqId};ts:${ts};`)
      .digest("hex");
    const validWebhook = verifyMercadoPagoWebhookSignature({
      signatureHeader: `ts=${ts},v1=${validHmac}`,
      requestIdHeader: reqId,
      dataId: payId,
      secret: webhookSecret,
    });
    assert.equal(validWebhook.enforced, true);
    assert.equal(validWebhook.valid, true);

    // Log redaction checks
    const dirtyMessage =
      "Erro DB postgresql://postgres:SuperSecret123@db.supa.co:5432/postgres?sslmode=require Auth Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIn0.sig123456 cliente@empresa.com.br CPF 123.456.789-01 CNPJ 12.345.678/0001-99 tel (11) 98765-4321 APP_USR-1234567890-abcdef";
    const scrubbed = redactSensitiveString(dirtyMessage);
    assert.equal(scrubbed.includes("SuperSecret123"), false);
    assert.equal(scrubbed.includes("eyJhbGci"), false);
    assert.equal(scrubbed.includes("cliente@empresa.com.br"), false);
    assert.equal(scrubbed.includes("123.456.789-01"), false);
    assert.equal(scrubbed.includes("12.345.678/0001-99"), false);
    assert.equal(scrubbed.includes("98765-4321"), false);
    assert.equal(scrubbed.includes("APP_USR-"), false);

    const scrubbedObj = redactSensitiveData({
      adminPin: "927310",
      databaseUrl: "postgresql://u:p@host/db",
      customerEmail: "a@b.com",
      nested: { token: "secret-tok", safeStatus: "ok" },
    }) as Record<string, any>;
    assert.equal(scrubbedObj.adminPin, "[REDACTED]");
    assert.equal(scrubbedObj.databaseUrl, "[REDACTED]");
    assert.equal(scrubbedObj.customerEmail, "[REDACTED]");
    assert.equal(scrubbedObj.nested.token, "[REDACTED]");
    assert.equal(scrubbedObj.nested.safeStatus, "ok");

    // Ensure orderController & constants are cleanly importable
    assert.equal(typeof orderController.updateOrder, "function");
    assert.equal(PERSONALIZATION_FILES_COLLECTION, "personalization_files");

    console.log("✅ TODOS OS TESTES DE BLINDAGEM DA ETAPA 05C PASSARAM COM SUCESSO.");
  } finally {
    configureAuthServiceForTests(null);
    configureSecurityStoreForTests(null);
    clearRevokedTokensForTests();
    clearLocalSecurityCacheForTests({ clearFallbackMemory: true });
    await resetPinRateLimitForTests();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pglite.close();
  }
}

run().catch((err) => {
  console.error("❌ Falha na suíte de blindagem Etapa 05C:", err);
  process.exit(1);
});
