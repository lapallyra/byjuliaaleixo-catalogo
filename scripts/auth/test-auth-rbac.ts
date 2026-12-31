import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../../apps/api/src/db/schema.js";
import {
  canAccessAdminTab,
  getEffectivePermissions,
  hasPermission,
  PERMISSION_MATRIX,
} from "../../packages/contracts/src/rbac.js";
import {
  computeLegacyVaultScopeHashServer,
  createPostgresRepositoryRegistry,
} from "../../apps/api/src/repositories/postgres/PostgresRepositories.js";
import {
  clearRevokedTokensForTests,
  configureAuthServiceForTests,
  hashPinForStorage,
  resetPinRateLimitForTests,
  resolveVerifiedCustomerFromRequest,
} from "../../apps/api/src/services/authService.js";
import { signAdminToken } from "../../apps/api/src/middleware/adminSession.js";
import { doesFirebaseCallerMatchCustomer } from "../../apps/api/src/services/pendingOwnershipVerificationService.js";
import { computeUserScopeHash } from "../../apps/admin/src/services/adminOfflineCrypto.js";

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function createSyntheticSupabaseJwt(
  payload: Record<string, unknown>,
  secret: string
): string {
  const header = toBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const normalizedPayload = {
    aud: "authenticated",
    ...payload,
  };
  const body = toBase64Url(JSON.stringify(normalizedPayload));
  const signingInput = `${header}.${body}`;
  const sig = crypto.createHmac("sha256", secret).update(signingInput).digest();
  return `${signingInput}.${toBase64Url(sig)}`;
}

async function run() {
  // Isolate runtime environment so server.ts never auto-binds port 3000 or touches external secrets
  process.env.VERCEL = "1";
  process.env.ADMIN_SESSION_SECRET = "test-only-ephemeral-session-secret-05a";

  const SUPABASE_TEST_SECRET = "test-only-supabase-jwt-secret-hs256-05a";
  const TEST_PIN = "8492";
  const HASHED_TEST_PIN = hashPinForStorage(TEST_PIN);

  const pglite = new PGlite();
  const db = drizzle(pglite, { schema });
  await migrate(db as any, { migrationsFolder: "./drizzle" });

  // Seed company + staff users across all 4 roles + inactive user + 2 customers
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
      legacyFirebaseId: "fb_admin_main",
      authUid: "fb_admin_main",
      name: "Julia Aleixo",
      email: "juualleixo@gmail.com",
      role: "ADMINISTRADOR",
      active: true,
    },
    {
      legacyFirebaseId: "fb_staff_atend",
      authUid: "fb_staff_atend",
      name: "Equipe Atendimento",
      email: "atendimento@lapallyra.com",
      role: "ATENDIMENTO",
      active: true,
    },
    {
      legacyFirebaseId: "fb_staff_prod",
      authUid: "fb_staff_prod",
      name: "Equipe Produção",
      email: "producao@lapallyra.com",
      role: "PRODUCAO",
      active: true,
    },
    {
      legacyFirebaseId: "fb_staff_fin",
      authUid: "fb_staff_fin",
      name: "Equipe Financeiro",
      email: "financeiro@lapallyra.com",
      role: "FINANCEIRO",
      active: true,
    },
    {
      legacyFirebaseId: "fb_staff_inactive",
      authUid: "fb_staff_inactive",
      name: "Usuário Desativado",
      email: "desativado@lapallyra.com",
      role: "FINANCEIRO",
      active: false,
    },
  ]);

  const [customerA, customerB] = await db
    .insert(schema.customers)
    .values([
      {
        code: "CUST001",
        companyId: "madrinha",
        authUid: "fb_cust_a",
        personType: "PF",
        name: "Cliente A",
        email: "cliente.a@example.com",
      },
      {
        code: "CUST002",
        companyId: "madrinha",
        authUid: "fb_cust_b",
        personType: "PF",
        name: "Cliente B",
        email: "cliente.b@example.com",
      },
    ])
    .returning();

  const repoRegistry = createPostgresRepositoryRegistry(db as any);

  const firebaseTokenMap: Record<
    string,
    { uid: string; email: string; email_verified: boolean; name: string }
  > = {
    "fb-tok-superadmin": {
      uid: "fb_admin_main",
      email: "juualleixo@gmail.com",
      email_verified: true,
      name: "Julia Aleixo",
    },
    "fb-tok-superadmin-2": {
      uid: "fb_admin_2",
      email: "lapallyra@gmail.com",
      email_verified: true,
      name: "LA PALLYRA",
    },
    "fb-tok-atend": {
      uid: "fb_staff_atend",
      email: "atendimento@lapallyra.com",
      email_verified: true,
      name: "Atendimento",
    },
    "fb-tok-prod": {
      uid: "fb_staff_prod",
      email: "producao@lapallyra.com",
      email_verified: true,
      name: "Produção",
    },
    "fb-tok-fin": {
      uid: "fb_staff_fin",
      email: "financeiro@lapallyra.com",
      email_verified: true,
      name: "Financeiro",
    },
    "fb-tok-inactive": {
      uid: "fb_staff_inactive",
      email: "desativado@lapallyra.com",
      email_verified: true,
      name: "Desativado",
    },
    "fb-tok-cust-a": {
      uid: "fb_cust_a",
      email: "cliente.a@example.com",
      email_verified: true,
      name: "Cliente A",
    },
    "fb-tok-cust-b": {
      uid: "fb_cust_b",
      email: "cliente.b@example.com",
      email_verified: true,
      name: "Cliente B",
    },
    "fb-tok-unverified": {
      uid: "fb_unverified",
      email: "juualleixo@gmail.com",
      email_verified: false,
      name: "Não verificado",
    },
  };

  configureAuthServiceForTests({
    authRepository: repoRegistry.auth,
    supabaseJwtSecret: SUPABASE_TEST_SECRET,
    supabaseUrl: "https://isolated-test.supabase.co",
    adminPin: HASHED_TEST_PIN,
    verifyFirebaseToken: async (token: string) => {
      const entry = firebaseTokenMap[token];
      if (!entry) {
        throw new Error("Invalid synthetic Firebase ID token");
      }
      const now = Math.floor(Date.now() / 1000);
      return {
        ...entry,
        iat: now,
        exp: now + 3600,
      };
    },
  });

  clearRevokedTokensForTests();
  resetPinRateLimitForTests();

  const { createApp } = await import("../../server.js");
  const app = await createApp();
  const server = await new Promise<import("node:http").Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function apiFetch(path: string, init?: RequestInit) {
    const res = await fetch(`${baseUrl}${path}`, init);
    const body = (await res.json().catch(() => ({}))) as Record<string, any>;
    return { status: res.status, body };
  }

  try {
    console.log("1. Validando matriz RBAC estática e login autorizado dos 4 papéis...");
    assert.equal(hasPermission("ADMINISTRADOR", "users", "soft_delete"), true);
    assert.equal(hasPermission("ATENDIMENTO", "orders", "create"), true);
    assert.equal(hasPermission("ATENDIMENTO", "finance", "read"), false);
    assert.equal(hasPermission("PRODUCAO", "production", "update"), true);
    assert.equal(hasPermission("PRODUCAO", "finance", "financial"), false);
    assert.equal(hasPermission("FINANCEIRO", "finance", "financial"), true);
    assert.equal(hasPermission("FINANCEIRO", "production", "update"), false);
    assert.equal(canAccessAdminTab("ATENDIMENTO", "orders"), true);
    assert.equal(canAccessAdminTab("ATENDIMENTO", "financeiro"), false);
    assert.equal(canAccessAdminTab("PRODUCAO", "control_center"), true);
    assert.equal(canAccessAdminTab("PRODUCAO", "users"), false);
    assert.equal(canAccessAdminTab("FINANCEIRO", "financeiro"), true);
    assert.equal(canAccessAdminTab("FINANCEIRO", "backup"), false);
    assert.ok(Object.keys(PERMISSION_MATRIX).length === 4);

    // Test all 4 roles + preserved 2nd super-admin via Firebase tokens
    const sessionTokens: Record<string, string> = {};
    for (const [label, tokenKey, expectedRole] of [
      ["ADMINISTRADOR_1", "fb-tok-superadmin", "ADMINISTRADOR"],
      ["ADMINISTRADOR_2", "fb-tok-superadmin-2", "ADMINISTRADOR"],
      ["ATENDIMENTO", "fb-tok-atend", "ATENDIMENTO"],
      ["PRODUCAO", "fb-tok-prod", "PRODUCAO"],
      ["FINANCEIRO", "fb-tok-fin", "FINANCEIRO"],
    ] as const) {
      const loginRes = await apiFetch("/api/admin/session", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ provider: "firebase" }),
      });
      assert.equal(loginRes.status, 200, `Login ${label} deve retornar 200`);
      assert.equal(loginRes.body.role, expectedRole);
      assert.ok(loginRes.body.token, `Sessão emitida para ${label}`);
      sessionTokens[label] = loginRes.body.token;

      // Verify /api/admin/permissions returns effective permissions
      const permRes = await apiFetch("/api/admin/permissions", {
        headers: { Authorization: `Bearer ${loginRes.body.token}` },
      });
      assert.equal(permRes.status, 200);
      assert.deepEqual(
        permRes.body.permissions,
        getEffectivePermissions(expectedRole)
      );
    }

    // Test Supabase JWT (HS256) login directly
    const nowSec = Math.floor(Date.now() / 1000);
    const supaFinJwt = createSyntheticSupabaseJwt(
      {
        sub: "supa_fin_uid_1",
        email: "financeiro@lapallyra.com",
        email_verified: true,
        iss: "https://isolated-test.supabase.co/auth/v1",
        iat: nowSec,
        exp: nowSec + 3600,
      },
      SUPABASE_TEST_SECRET
    );
    const supaLogin = await apiFetch("/api/admin/session", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${supaFinJwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ provider: "supabase" }),
    });
    assert.equal(supaLogin.status, 200);
    assert.equal(supaLogin.body.role, "FINANCEIRO");
    assert.equal(supaLogin.body.provider, "supabase");

    console.log("2. Validando bloqueio de usuário comum, e-mail não verificado e usuário desativado...");
    const customerSessionTry = await apiFetch("/api/admin/session", {
      method: "POST",
      headers: { Authorization: "Bearer fb-tok-cust-a" },
    });
    assert.equal(customerSessionTry.status, 403);

    const customerOrdersTry = await apiFetch("/api/orders", {
      headers: { Authorization: "Bearer fb-tok-cust-a" },
    });
    assert.equal(customerOrdersTry.status, 403);

    const unverifiedTry = await apiFetch("/api/admin/session", {
      method: "POST",
      headers: { Authorization: "Bearer fb-tok-unverified" },
    });
    assert.equal(unverifiedTry.status, 403);
    assert.equal(unverifiedTry.body.code, "EMAIL_NOT_VERIFIED");

    const inactiveTry = await apiFetch("/api/admin/session", {
      method: "POST",
      headers: { Authorization: "Bearer fb-tok-inactive" },
    });
    assert.equal(inactiveTry.status, 403);
    assert.equal(inactiveTry.body.code, "ADMIN_USER_INACTIVE");

    // Runtime deactivation test: active user holds a valid token, then is deactivated in DB
    const atendTokenBeforeDeactivate = sessionTokens.ATENDIMENTO;
    await db
      .update(schema.adminUsers)
      .set({ active: false })
      .where(eq(schema.adminUsers.email, "atendimento@lapallyra.com"));

    const deactivatedSessionUse = await apiFetch("/api/admin/session", {
      headers: { Authorization: `Bearer ${atendTokenBeforeDeactivate}` },
    });
    assert.equal(deactivatedSessionUse.status, 403);
    assert.equal(deactivatedSessionUse.body.code, "ADMIN_USER_INACTIVE");

    const deactivatedRefreshUse = await apiFetch("/api/admin/session/refresh", {
      method: "POST",
      headers: { Authorization: `Bearer ${atendTokenBeforeDeactivate}` },
    });
    assert.equal(deactivatedRefreshUse.status, 403);

    // Reactivate ATENDIMENTO for remaining RBAC tests
    await db
      .update(schema.adminUsers)
      .set({ active: true })
      .where(eq(schema.adminUsers.email, "atendimento@lapallyra.com"));

    console.log("3. Validando expiração, rotação (refresh) e revogação (logout) de sessão...");
    const expiredInternal = signAdminToken(-30, "juualleixo@gmail.com", {
      role: "ADMINISTRADOR",
      email: "juualleixo@gmail.com",
    });
    const expiredInternalRes = await apiFetch("/api/admin/session", {
      headers: { Authorization: `Bearer ${expiredInternal.token}` },
    });
    assert.equal(expiredInternalRes.status, 401);

    const expiredSupaJwt = createSyntheticSupabaseJwt(
      {
        sub: "supa_fin_uid_1",
        email: "financeiro@lapallyra.com",
        email_verified: true,
        iss: "https://isolated-test.supabase.co/auth/v1",
        iat: nowSec - 7200,
        exp: nowSec - 10,
      },
      SUPABASE_TEST_SECRET
    );
    const expiredSupaRes = await apiFetch("/api/admin/session", {
      headers: { Authorization: `Bearer ${expiredSupaJwt}` },
    });
    assert.equal(expiredSupaRes.status, 401);

    // Token refresh rotation revokes old JTI and issues a valid new token
    const adminOldToken = sessionTokens.ADMINISTRADOR_1;
    const refreshRes = await apiFetch("/api/admin/session/refresh", {
      method: "POST",
      headers: { Authorization: `Bearer ${adminOldToken}` },
    });
    assert.equal(refreshRes.status, 200);
    assert.ok(refreshRes.body.token && refreshRes.body.token !== adminOldToken);
    const adminFreshToken = refreshRes.body.token;

    const replayOldRes = await apiFetch("/api/admin/session", {
      headers: { Authorization: `Bearer ${adminOldToken}` },
    });
    assert.equal(replayOldRes.status, 401);

    // Explicit logout revokes current session
    const logoutRes = await apiFetch("/api/admin/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${adminFreshToken}` },
    });
    assert.equal(logoutRes.status, 200);
    assert.equal(logoutRes.body.revoked, true);

    const postLogoutRes = await apiFetch("/api/admin/session", {
      headers: { Authorization: `Bearer ${adminFreshToken}` },
    });
    assert.equal(postLogoutRes.status, 401);

    console.log("4. Validando exigência de PIN e bloqueio por papel insuficiente em rotas críticas da API...");
    // Pre-PIN token must be blocked with ADMIN_PIN_REQUIRED on protected operational routes
    const prePinTry = await apiFetch("/api/payment/status", {
      headers: { Authorization: `Bearer ${sessionTokens.FINANCEIRO}` },
    });
    assert.equal(prePinTry.status, 403);
    assert.equal(prePinTry.body.code, "ADMIN_PIN_REQUIRED");

    // Verify PIN for staff role tokens before exercising RBAC matrix routes
    async function verifyRolePin(token: string): Promise<string> {
      const pinUp = await apiFetch("/api/admin/verify-pin", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ pin: TEST_PIN }),
      });
      assert.equal(pinUp.status, 200);
      assert.equal(pinUp.body.pinVerified, true);
      return pinUp.body.token;
    }

    const prodToken = await verifyRolePin(sessionTokens.PRODUCAO);
    const atendToken = await verifyRolePin(sessionTokens.ATENDIMENTO);
    const finToken = await verifyRolePin(sessionTokens.FINANCEIRO);

    for (const [token, method, path, body] of [
      [prodToken, "GET", "/api/payment/status", undefined],
      [prodToken, "GET", "/api/admin/pending-debt-alerts", undefined],
      [prodToken, "DELETE", "/api/admin/customers/cust-1", undefined],
      [prodToken, "DELETE", "/api/admin/orders/ord-1", undefined],
      [prodToken, "POST", "/api/admin/storage/sanitize", {}],
      [atendToken, "POST", "/api/production/start", {}],
      [atendToken, "POST", "/api/inventory/insumos", {}],
      [atendToken, "GET", "/api/payment/status", undefined],
      [atendToken, "DELETE", "/api/admin/orders/ord-1", undefined],
      [finToken, "POST", "/api/production/start", {}],
      [finToken, "POST", "/api/inventory/insumos", {}],
      [finToken, "DELETE", "/api/admin/orders/ord-1", undefined],
      [finToken, "POST", "/api/admin/storage/sanitize", {}],
    ] as const) {
      const denied = await apiFetch(path, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      assert.equal(
        denied.status,
        403,
        `Esperado 403 em ${method} ${path} para token com papel restrito, recebido ${denied.status}`
      );
      assert.equal(denied.body.code, "INSUFFICIENT_ROLE_PERMISSION");
    }

    // Verify FIN role CAN pass RBAC guard on finance endpoint (does not return 401/403)
    const finAllowed = await apiFetch("/api/payment/status", {
      headers: { Authorization: `Bearer ${finToken}` },
    });
    assert.notEqual(finAllowed.status, 401);
    assert.notEqual(finAllowed.status, 403);

    console.log("5. Validando PIN administrativo no servidor e proteção contra força bruta...");
    for (let attempt = 1; attempt <= 4; attempt++) {
      const badPin = await apiFetch("/api/admin/verify-pin", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${sessionTokens.ADMINISTRADOR_2}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ pin: "0000" }),
      });
      assert.equal(badPin.status, 401);
      assert.equal(badPin.body.remainingAttempts, 5 - attempt);
    }

    const lockPin = await apiFetch("/api/admin/verify-pin", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionTokens.ADMINISTRADOR_2}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ pin: "0000" }),
    });
    assert.equal(lockPin.status, 429);
    assert.equal(lockPin.body.code, "PIN_LOCKED");

    // Even valid PIN is blocked while lock is active
    const lockedValidAttempt = await apiFetch("/api/admin/verify-pin", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionTokens.ADMINISTRADOR_2}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ pin: TEST_PIN }),
    });
    assert.equal(lockedValidAttempt.status, 429);

    resetPinRateLimitForTests();
    const validPinRes = await apiFetch("/api/admin/verify-pin", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionTokens.ADMINISTRADOR_2}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ pin: TEST_PIN }),
    });
    assert.equal(validPinRes.status, 200);
    assert.equal(validPinRes.body.pinVerified, true);
    assert.ok(validPinRes.body.token);
    assert.equal(JSON.stringify(validPinRes.body).includes(TEST_PIN), false);

    console.log("6. Validando isolamento entre clientes e preservação de identidades legadas...");
    const fakeReqA = {
      headers: { authorization: "Bearer fb-tok-cust-a" },
    } as any;
    const fakeReqB = {
      headers: { authorization: "Bearer fb-tok-cust-b" },
    } as any;

    const callerA = await resolveVerifiedCustomerFromRequest(fakeReqA);
    const callerB = await resolveVerifiedCustomerFromRequest(fakeReqB);
    assert.ok(callerA && callerB);
    assert.deepEqual(callerA.customerIds, [customerA.id]);
    assert.deepEqual(callerB.customerIds, [customerB.id]);
    assert.equal(callerA.customerIds.includes(customerB.id), false);
    assert.equal(
      doesFirebaseCallerMatchCustomer(
        { uid: callerA.uid, email: callerA.email, emailVerified: true, linkedAuthUids: callerA.linkedAuthUids },
        ["cliente.b@example.com"],
        ["fb_cust_b"]
      ),
      false
    );

    // Reject hijack linking when emails do not match
    const attackerSupaJwt = createSyntheticSupabaseJwt(
      {
        sub: "supa_attacker",
        email: "attacker@example.com",
        email_verified: true,
        iss: "https://isolated-test.supabase.co/auth/v1",
        iat: nowSec,
        exp: nowSec + 3600,
      },
      SUPABASE_TEST_SECRET
    );
    const mismatchLinkRes = await apiFetch("/api/auth/link-identity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        firebaseToken: "fb-tok-cust-a",
        supabaseToken: attackerSupaJwt,
      }),
    });
    assert.equal(mismatchLinkRes.status, 403);
    assert.equal(mismatchLinkRes.body.code, "IDENTITY_EMAIL_MISMATCH");

    // Valid ownership-verified Firebase <-> Supabase identity linking for Customer A
    const custASupaJwt = createSyntheticSupabaseJwt(
      {
        sub: "supa_cust_a",
        email: "cliente.a@example.com",
        email_verified: true,
        iss: "https://isolated-test.supabase.co/auth/v1",
        iat: nowSec,
        exp: nowSec + 3600,
      },
      SUPABASE_TEST_SECRET
    );
    const linkOk = await apiFetch("/api/auth/link-identity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        firebaseToken: "fb-tok-cust-a",
        supabaseToken: custASupaJwt,
      }),
    });
    assert.equal(linkOk.status, 200);
    const expectedVaultHash = await computeUserScopeHash("fb_cust_a");
    assert.equal(linkOk.body.link.legacyVaultScopeHash, expectedVaultHash);
    assert.equal(computeLegacyVaultScopeHashServer("fb_cust_a"), expectedVaultHash);

    // Conflict guard: cannot bind supa_cust_a to fb_cust_b
    const conflictLink = await apiFetch("/api/auth/link-identity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        firebaseToken: "fb-tok-cust-b",
        supabaseToken: custASupaJwt,
      }),
    });
    assert.equal(conflictLink.status, 403); // email mismatch also protects it

    // After linking, calling resolveVerifiedCustomerFromRequest with Supabase JWT resolves Customer A and keeps fb_cust_a in linkedAuthUids
    const callerASupa = await resolveVerifiedCustomerFromRequest({
      headers: { authorization: `Bearer ${custASupaJwt}` },
    } as any);
    assert.ok(callerASupa);
    assert.equal(callerASupa.provider, "supabase");
    assert.deepEqual(callerASupa.customerIds, [customerA.id]);
    assert.equal(callerASupa.linkedAuthUids.includes("fb_cust_a"), true);
    assert.equal(callerASupa.linkedAuthUids.includes("supa_cust_a"), true);
    assert.equal(callerASupa.legacyVaultScopeHash, expectedVaultHash);
    assert.equal(callerASupa.customerIds.includes(customerB.id), false);

    // Link staff user PRODUCAO to Supabase and login via Supabase UID
    const prodSupaJwt = createSyntheticSupabaseJwt(
      {
        sub: "supa_staff_prod",
        email: "producao@lapallyra.com",
        email_verified: true,
        iss: "https://isolated-test.supabase.co/auth/v1",
        iat: nowSec,
        exp: nowSec + 3600,
      },
      SUPABASE_TEST_SECRET
    );
    const linkStaff = await apiFetch("/api/auth/link-identity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        firebaseToken: "fb-tok-prod",
        supabaseToken: prodSupaJwt,
      }),
    });
    assert.equal(linkStaff.status, 200);
    assert.equal(linkStaff.body.link.role, "PRODUCAO");

    const supaProdSession = await apiFetch("/api/admin/session", {
      method: "POST",
      headers: { Authorization: `Bearer ${prodSupaJwt}` },
    });
    assert.equal(supaProdSession.status, 200);
    assert.equal(supaProdSession.body.role, "PRODUCAO");
    assert.equal(supaProdSession.body.identityMapId, linkStaff.body.link.id);

    console.log("✅ TODOS OS TESTES ISOLADOS DA ETAPA 05A PASSARAM COM SUCESSO.");
  } finally {
    configureAuthServiceForTests(null);
    clearRevokedTokensForTests();
    await resetPinRateLimitForTests();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pglite.close();
  }
}

run().catch((err) => {
  console.error("❌ Falha na validação isolada da Etapa 05A:", err);
  process.exit(1);
});
