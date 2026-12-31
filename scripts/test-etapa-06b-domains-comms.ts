import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import vm from "node:vm";

import {
  OFFICIAL_ADMIN_ORIGIN,
  OFFICIAL_API_ORIGIN,
  OFFICIAL_APEX_ORIGIN,
  OFFICIAL_PUBLIC_ORIGIN,
  OFFICIAL_SITE_ORIGIN,
  resolveServerAdminOrigin,
  resolveServerApiOrigin,
  resolveServerPublicOrigin,
} from "../packages/domain-rules/src/publicDomain.js";
import { buildApiUrl, OFFICIAL_DOMAINS } from "../packages/api-client/src/httpClient.js";
import { createApp, isAllowedOrigin } from "../apps/api/src/server.js";
import { verifyMercadoPagoWebhookSignature } from "../apps/api/src/controllers/paymentController.js";
import { buildAdminOrderUrl } from "../apps/api/src/services/telegramOrderNotification.js";
import { PBKDF2_ITERATIONS, computeUserScopeHash } from "../apps/admin/src/services/adminOfflineCrypto.js";
import {
  VAULT_TRANSFER_FORMAT,
  createVaultTransferBundle,
  decryptVaultTransferBundle,
} from "../apps/admin/src/services/adminOfflineVaultTransfer.js";

const ROOT = process.cwd();

function readFile(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

function extractErrorFilterScript(htmlPath: string): string {
  const html = readFile(htmlPath);
  const match = html.match(/<script id="error-filter">([\s\S]*?)<\/script>/i);
  assert.ok(match && match[1], `Missing <script id="error-filter"> in ${htmlPath}`);
  return match[1];
}

async function testWindowFetchGuard(htmlPath: string): Promise<void> {
  const scriptCode = extractErrorFilterScript(htmlPath);

  const listeners: Array<(evt: any) => void> = [];
  const fetchCalls: Array<{ input: string; init?: any }> = [];

  const nativeFetch = async (input: string, init?: any) => {
    fetchCalls.push({ input, init });
    if (input.includes("network-fail")) {
      throw new TypeError("Failed to fetch");
    }
    return { ok: true, status: 200, url: input, headers: init?.headers || {} };
  };

  // Simulate Window prototype with a getter-only `fetch` property (like Chrome's restricted descriptor)
  const windowProto: Record<string, any> = {};
  Object.defineProperty(windowProto, "fetch", {
    configurable: true,
    enumerable: true,
    get: () => nativeFetch,
    set: undefined,
  });

  const mockWindow = Object.create(windowProto);
  mockWindow.window = mockWindow;
  mockWindow.addEventListener = (type: string, fn: (evt: any) => void) => {
    if (type === "error") listeners.push(fn);
  };

  vm.runInNewContext(scriptCode, { window: mockWindow, Object, String, RegExp });

  // 1. Extension monkey-patch attempt must NOT throw
  assert.doesNotThrow(() => {
    mockWindow.fetch = () => "hijacked";
  }, `${htmlPath}: setting window.fetch should not throw when getter-only`);

  // 2. Native fetch remains intact and receives exact URL + auth headers
  const res = await mockWindow.fetch("https://api.byjuliaaleixo.online/api/health", {
    headers: { Authorization: "Bearer secret-jwt" },
  });
  assert.equal(res.ok, true);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].input, "https://api.byjuliaaleixo.online/api/health");
  assert.equal(fetchCalls[0].init?.headers?.Authorization, "Bearer secret-jwt");

  // 3. Legitimate network failures MUST still reject (never swallowed)
  await assert.rejects(
    () => mockWindow.fetch("https://api.byjuliaaleixo.online/network-fail"),
    /Failed to fetch/
  );

  // 4. Targeted extension getter-only fetch error IS suppressed
  let extPrevented = false;
  let extStopped = false;
  const extEvent = {
    message: "Uncaught TypeError: Cannot set property fetch of #<Window> which has only a getter",
    filename: "chrome-extension://hoklmmgfnpapgjgcpechhaamimifchmp/frame_ant/frame_ant.js",
    error: new TypeError("Cannot set property fetch of #<Window> which has only a getter"),
    preventDefault: () => {
      extPrevented = true;
    },
    stopImmediatePropagation: () => {
      extStopped = true;
    },
  };
  for (const fn of listeners) fn(extEvent);
  assert.equal(extPrevented, true, `${htmlPath}: extension fetch error must be prevented`);
  assert.equal(extStopped, true, `${htmlPath}: extension fetch error must stop propagation`);

  // 5. Real app error MUST NOT be suppressed
  let appPrevented = false;
  const appEvent = {
    message: "TypeError: Failed to fetch",
    filename: "https://www.byjuliaaleixo.online/assets/index.js",
    error: new TypeError("Failed to fetch"),
    preventDefault: () => {
      appPrevented = true;
    },
    stopImmediatePropagation: () => {},
  };
  for (const fn of listeners) fn(appEvent);
  assert.equal(appPrevented, false, `${htmlPath}: real app fetch error must NEVER be suppressed`);

  // 6. Unrelated extension error (not about fetch) MUST NOT be suppressed
  let otherExtPrevented = false;
  const otherExtEvent = {
    message: "TypeError: Cannot set property location of #<Window> which has only a getter",
    filename: "chrome-extension://hoklmmgfnpapgjgcpechhaamimifchmp/other.js",
    error: new TypeError("Cannot set property location of #<Window> which has only a getter"),
    preventDefault: () => {
      otherExtPrevented = true;
    },
    stopImmediatePropagation: () => {},
  };
  for (const fn of listeners) fn(otherExtEvent);
  assert.equal(
    otherExtPrevented,
    false,
    `${htmlPath}: non-fetch extension error must NOT be suppressed`
  );
}

async function run() {
  console.log("=== ETAPA 06B | Automated Domain, CORS, Webhook, PWA & Fetch Guard Verification ===");

  // 1. Canonical domains & resolvers
  assert.equal(OFFICIAL_SITE_ORIGIN, "https://www.byjuliaaleixo.online");
  assert.equal(OFFICIAL_PUBLIC_ORIGIN, "https://www.byjuliaaleixo.online");
  assert.equal(OFFICIAL_APEX_ORIGIN, "https://byjuliaaleixo.online");
  assert.equal(OFFICIAL_ADMIN_ORIGIN, "https://admin.byjuliaaleixo.online");
  assert.equal(OFFICIAL_API_ORIGIN, "https://api.byjuliaaleixo.online");
  assert.deepEqual(OFFICIAL_DOMAINS, {
    site: "https://www.byjuliaaleixo.online",
    apex: "https://byjuliaaleixo.online",
    admin: "https://admin.byjuliaaleixo.online",
    api: "https://api.byjuliaaleixo.online",
  });

  const prevPublicUrl = process.env.PUBLIC_APP_URL;
  const prevApiUrl = process.env.API_APP_URL;
  const prevAdminUrl = process.env.ADMIN_APP_URL;
  delete process.env.PUBLIC_APP_URL;
  delete process.env.API_APP_URL;
  delete process.env.ADMIN_APP_URL;

  try {
    assert.equal(
      resolveServerPublicOrigin({ headers: { host: "api.byjuliaaleixo.online" }, protocol: "https" }),
      "https://www.byjuliaaleixo.online"
    );
    assert.equal(
      resolveServerPublicOrigin({ headers: { host: "byjuliaaleixo.online" }, protocol: "https" }),
      "https://www.byjuliaaleixo.online"
    );
    assert.equal(
      resolveServerPublicOrigin({ headers: { host: "localhost:3000" }, protocol: "http" }),
      "http://localhost:3000"
    );
    assert.equal(
      resolveServerApiOrigin({ headers: { host: "www.byjuliaaleixo.online" }, protocol: "https" }),
      "https://api.byjuliaaleixo.online"
    );
    assert.equal(
      resolveServerAdminOrigin({ headers: { host: "api.byjuliaaleixo.online" }, protocol: "https" }),
      "https://admin.byjuliaaleixo.online"
    );
    assert.equal(
      buildAdminOrderUrl("LP-2026-0099"),
      "https://admin.byjuliaaleixo.online/pedidos/LP-2026-0099"
    );
    assert.equal(
      buildApiUrl("/api/health", "https://api.byjuliaaleixo.online"),
      "https://api.byjuliaaleixo.online/api/health"
    );
    assert.equal(buildApiUrl("/api/health"), "/api/health");
  } finally {
    if (prevPublicUrl !== undefined) process.env.PUBLIC_APP_URL = prevPublicUrl;
    if (prevApiUrl !== undefined) process.env.API_APP_URL = prevApiUrl;
    if (prevAdminUrl !== undefined) process.env.ADMIN_APP_URL = prevAdminUrl;
  }
  console.log("[PASS] 1. Official domains, server/client resolvers & Telegram admin order URL");

  // 2. Strict CORS origin policy checks
  assert.equal(isAllowedOrigin("https://www.byjuliaaleixo.online", undefined, { isProduction: true }), true);
  assert.equal(isAllowedOrigin("https://byjuliaaleixo.online", undefined, { isProduction: true }), true);
  assert.equal(isAllowedOrigin("https://admin.byjuliaaleixo.online", undefined, { isProduction: true }), true);
  assert.equal(isAllowedOrigin("https://api.byjuliaaleixo.online", undefined, { isProduction: true }), true);
  assert.equal(isAllowedOrigin("http://www.byjuliaaleixo.online", undefined, { isProduction: true }), false);
  assert.equal(isAllowedOrigin("https://evil.example.com", undefined, { isProduction: true }), false);
  assert.equal(isAllowedOrigin("https://random-preview.vercel.app", undefined, { isProduction: true }), false);
  console.log("[PASS] 2. Restrictive production CORS origin allowlist");

  // 3. Live Express API HTTP tests (CORS preflight, auth boundary, simulated Mercado Pago webhook)
  const prevWebhookSecret = process.env.MERCADOPAGO_WEBHOOK_SECRET;
  const testWebhookSecret = "test_mp_webhook_secret_etapa_06b_2026";
  process.env.MERCADOPAGO_WEBHOOK_SECRET = testWebhookSecret;

  const app = await createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 3a. Preflight from www.byjuliaaleixo.online
    const preflightSite = await fetch(`${baseUrl}/api/health`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://www.byjuliaaleixo.online",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Authorization, X-Checkout-Token, X-Review-Token, X-Remaining-Slug",
      },
    });
    assert.equal(preflightSite.status, 204);
    assert.equal(preflightSite.headers.get("access-control-allow-origin"), "https://www.byjuliaaleixo.online");
    assert.equal(preflightSite.headers.get("access-control-allow-credentials"), "true");
    const allowHeaders = preflightSite.headers.get("access-control-allow-headers") || "";
    for (const h of [
      "Authorization",
      "X-Checkout-Token",
      "X-Review-Token",
      "X-Remaining-Slug",
      "X-Personalization-Session",
      "X-Storage-Path",
      "X-Reservation-Token",
      "Idempotency-Key",
    ]) {
      assert.ok(allowHeaders.includes(h), `Missing CORS allowed header: ${h}`);
    }

    // 3b. Preflight from admin.byjuliaaleixo.online
    const preflightAdmin = await fetch(`${baseUrl}/api/admin/session`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://admin.byjuliaaleixo.online",
        "Access-Control-Request-Method": "POST",
      },
    });
    assert.equal(preflightAdmin.status, 204);
    assert.equal(preflightAdmin.headers.get("access-control-allow-origin"), "https://admin.byjuliaaleixo.online");

    // 3c. Preflight from apex byjuliaaleixo.online
    const preflightApex = await fetch(`${baseUrl}/api/health`, {
      method: "OPTIONS",
      headers: { Origin: "https://byjuliaaleixo.online" },
    });
    assert.equal(preflightApex.status, 204);
    assert.equal(preflightApex.headers.get("access-control-allow-origin"), "https://byjuliaaleixo.online");

    // 3d. Preflight from untrusted origin MUST be rejected with 403 and NO ACAO
    const preflightEvil = await fetch(`${baseUrl}/api/health`, {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example.com" },
    });
    assert.equal(preflightEvil.status, 403);
    assert.equal(preflightEvil.headers.get("access-control-allow-origin"), null);

    // 3e. GET /api/health with official Origin
    const healthRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "https://admin.byjuliaaleixo.online" },
    });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get("access-control-allow-origin"), "https://admin.byjuliaaleixo.online");
    const healthBody = (await healthRes.json()) as any;
    assert.equal(healthBody.ok, true);
    assert.equal(healthBody.service, "lapallyra-api");
    assert.equal(healthBody.apiOrigin, "https://api.byjuliaaleixo.online");

    // 3f. Auth boundary check with cross-origin Admin header
    const unauthAdmin = await fetch(`${baseUrl}/api/admin/session`, {
      method: "POST",
      headers: {
        Origin: "https://admin.byjuliaaleixo.online",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ provider: "firebase" }),
    });
    assert.equal(unauthAdmin.status, 401);
    assert.equal(unauthAdmin.headers.get("access-control-allow-origin"), "https://admin.byjuliaaleixo.online");

    // 3g. Simulated Mercado Pago webhook HMAC verification (unit + HTTP forwarded from legacy domain)
    const paymentId = "9876543210";
    const reqId = "mp-req-06b-forwarded-001";
    const ts = String(Math.floor(Date.now() / 1000));
    const manifest = `id:${paymentId};request-id:${reqId};ts:${ts};`;
    const validHmac = crypto
      .createHmac("sha256", testWebhookSecret)
      .update(manifest)
      .digest("hex");

    const sigOk = verifyMercadoPagoWebhookSignature({
      signatureHeader: `ts=${ts},v1=${validHmac}`,
      requestIdHeader: reqId,
      dataId: paymentId,
      secret: testWebhookSecret,
      isProduction: true,
    });
    assert.equal(sigOk.enforced, true);
    assert.equal(sigOk.valid, true);

    const sigBad = verifyMercadoPagoWebhookSignature({
      signatureHeader: `ts=${ts},v1=${"0".repeat(64)}`,
      requestIdHeader: reqId,
      dataId: paymentId,
      secret: testWebhookSecret,
      isProduction: true,
    });
    assert.equal(sigBad.enforced, true);
    assert.equal(sigBad.valid, false);

    // Invalid signature over HTTP (simulating Vercel rewrite forwarding from www.byjuliaaleixo.online)
    const webhookInvalidRes = await fetch(`${baseUrl}/api/payment/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-Host": "www.byjuliaaleixo.online",
        "X-Forwarded-Proto": "https",
        "x-request-id": reqId,
        "x-signature": `ts=${ts},v1=${"f".repeat(64)}`,
      },
      body: JSON.stringify({
        type: "payment",
        data: { id: paymentId },
      }),
    });
    assert.equal(webhookInvalidRes.status, 401);
    const webhookInvalidBody = (await webhookInvalidRes.json()) as any;
    assert.equal(webhookInvalidBody.code, "INVALID_WEBHOOK_SIGNATURE");

    // Non-payment event forwarded preserves POST + JSON body and responds 200
    const webhookIgnoredRes = await fetch(`${baseUrl}/api/payment/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-Host": "byjuliaaleixo.online",
        "X-Forwarded-Proto": "https",
        "x-request-id": reqId,
        "x-signature": `ts=${ts},v1=${validHmac}`,
      },
      body: JSON.stringify({
        type: "merchant_order",
        data: { id: paymentId },
      }),
    });
    assert.equal(webhookIgnoredRes.status, 200);
    const webhookIgnoredBody = (await webhookIgnoredRes.json()) as any;
    assert.equal(webhookIgnoredBody.success, true);
  } finally {
    if (prevWebhookSecret === undefined) {
      delete process.env.MERCADOPAGO_WEBHOOK_SECRET;
    } else {
      process.env.MERCADOPAGO_WEBHOOK_SECRET = prevWebhookSecret;
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  console.log("[PASS] 3. Cross-origin CORS preflight, auth boundary & Mercado Pago webhook signature tests");

  // 4. Route conflict resolution (/approval/:code) & zero raw /api fetch check
  const siteAppTsx = readFile("apps/site/src/App.tsx");
  const siteInnerTsx = readFile("apps/site/src/components/Site/SiteApp.tsx");
  assert.equal((siteAppTsx.match(/path="\/approval\/:code"/g) || []).length, 1);
  assert.equal(siteInnerTsx.includes("/approval/:code"), false);
  assert.equal(siteInnerTsx.includes("OrderApprovalPage"), false);
  assert.equal(
    fs.existsSync(path.join(ROOT, "apps/site/src/components/Approval/OrderApprovalPage.tsx")),
    false
  );
  console.log("[PASS] 4. /approval/:code conflict resolved cleanly (single canonical route)");

  // 5. window.fetch extension error-filter validation on BOTH site & admin index.html
  await testWindowFetchGuard("apps/site/index.html");
  await testWindowFetchGuard("apps/admin/index.html");
  console.log("[PASS] 5. window.fetch extension guard validated on apps/site and apps/admin");

  // 6. Encrypted cross-origin IndexedDB vault transfer round-trip & security checks
  assert.equal(PBKDF2_ITERATIONS, 600_000);
  const ownerScope = await computeUserScopeHash("admin-owner@byjuliaaleixo.online");
  const otherScope = await computeUserScopeHash("other-admin@byjuliaaleixo.online");
  const transferPassphrase = "Cofre Seguro LaPallyra 2027!";

  // Weak passphrase must be rejected
  await assert.rejects(
    () =>
      createVaultTransferBundle({
        userScope: ownerScope,
        passphrase: "1234",
        drafts: [],
        queueItems: [],
        iterations: 10_000,
      }),
    /PIN administrativo|senha forte/i
  );

  const bundle = await createVaultTransferBundle({
    userScope: ownerScope,
    passphrase: transferPassphrase,
    sourceOrigin: "https://byjuliaaleixo.online",
    iterations: 10_000,
    drafts: [
      {
        localId: "draft_001",
        userScope: ownerScope,
        deviceId: "dev_old",
        customerName: "Cliente Confidencial Teste",
        deliveryDate: "2026-12-20",
        deliveryMethod: "pickup",
        observations: "Gravação especial confidencial",
        items: [{ name: "Taça Cristal", quantity: 4, price: 89.9 }],
        total: 359.6,
        status: "pending_sync",
        createdAt: "2026-12-01T10:00:00.000Z",
        updatedAt: "2026-12-01T10:05:00.000Z",
      },
    ],
    queueItems: [
      {
        id: "offline_draft_draft_001",
        userScope: ownerScope,
        deviceId: "dev_old",
        type: "create_order_draft",
        targetId: "draft_001",
        payload: { localDraftId: "draft_001", customerName: "Cliente Confidencial Teste" },
        summary: "Novo pedido (rascunho): Cliente Confidencial Teste",
        status: "pending",
        attempts: 0,
        createdAt: "2026-12-01T10:00:00.000Z",
        updatedAt: "2026-12-01T10:05:00.000Z",
      },
    ],
  });

  assert.equal(bundle.format, VAULT_TRANSFER_FORMAT);
  const serialized = JSON.stringify(bundle);
  assert.equal(serialized.includes("Cliente Confidencial Teste"), false, "Plaintext leaked in transfer bundle!");
  assert.equal(serialized.includes("Gravação especial confidencial"), false, "Observations leaked in transfer bundle!");

  // Successful decrypt by same owner
  const restored = await decryptVaultTransferBundle({
    expectedUserScope: ownerScope,
    passphrase: transferPassphrase,
    rawPackage: serialized,
  });
  assert.equal(restored.drafts.length, 1);
  assert.equal(restored.drafts[0].customerName, "Cliente Confidencial Teste");
  assert.equal(restored.queueItems.length, 1);
  assert.equal(restored.sourceOrigin, "https://byjuliaaleixo.online");

  // Reject cross-user import
  await assert.rejects(
    () =>
      decryptVaultTransferBundle({
        expectedUserScope: otherScope,
        passphrase: transferPassphrase,
        rawPackage: serialized,
      }),
    /outro usuário/i
  );

  // Reject wrong passphrase
  await assert.rejects(
    () =>
      decryptVaultTransferBundle({
        expectedUserScope: ownerScope,
        passphrase: "Senha Errada Qualquer 999!",
        rawPackage: serialized,
      }),
    /incorreta/i
  );

  // Reject tampered ciphertext/integrity
  const tampered = { ...bundle, envelope: { ...bundle.envelope, ct: `${bundle.envelope.ct}A` } };
  await assert.rejects(
    () =>
      decryptVaultTransferBundle({
        expectedUserScope: ownerScope,
        passphrase: transferPassphrase,
        rawPackage: JSON.stringify(tampered),
      }),
    /Integridade/i
  );
  console.log("[PASS] 6. Encrypted IndexedDB cross-origin vault transfer validated");

  // 7. Vercel configs & Admin PWA manifest/SW assertions
  const siteVercel = JSON.parse(readFile("apps/site/vercel.json"));
  const adminVercel = JSON.parse(readFile("apps/admin/vercel.json"));
  const apiVercel = JSON.parse(readFile("apps/api/vercel.json"));
  const adminManifest = JSON.parse(readFile("apps/admin/public/manifest.webmanifest"));
  const adminSw = readFile("apps/admin/public/sw.js");

  assert.equal(siteVercel.rewrites[0].source, "/api/:path*");
  assert.equal(siteVercel.rewrites[0].destination, "https://api.byjuliaaleixo.online/api/:path*");
  assert.equal(siteVercel.rewrites[1].source, "/r/:codigo");
  assert.equal(siteVercel.rewrites[1].destination, "https://api.byjuliaaleixo.online/r/:codigo");
  assert.equal(siteVercel.rewrites[2].source, "/(.*)");
  assert.ok(
    siteVercel.redirects.some(
      (r: any) => r.source === "/admin/:path*" && r.destination === "https://admin.byjuliaaleixo.online/:path*"
    )
  );

  assert.equal(adminVercel.rewrites[0].source, "/api/:path*");
  assert.equal(adminVercel.rewrites[0].destination, "https://api.byjuliaaleixo.online/api/:path*");
  assert.ok(
    adminVercel.redirects.some((r: any) => r.source === "/admin/:path*" && r.destination === "/:path*")
  );

  assert.ok(apiVercel.rewrites.some((r: any) => r.source === "/api/(.*)" && r.destination === "/api/index"));
  assert.ok(apiVercel.rewrites.some((r: any) => r.source === "/r/(.*)" && r.destination === "/api/index"));

  assert.equal(adminManifest.id, "/");
  assert.equal(adminManifest.start_url, "/");
  assert.equal(adminManifest.scope, "/");
  assert.equal(adminManifest.display, "standalone");
  assert.ok(adminManifest.short_name.length <= 12);
  assert.ok(adminManifest.icons.some((i: any) => i.purpose === "any"));
  assert.ok(adminManifest.icons.some((i: any) => i.purpose === "maskable"));
  assert.ok(adminSw.includes("url.origin !== self.location.origin"));
  assert.ok(adminSw.includes('url.pathname.startsWith("/api/")'));
  console.log("[PASS] 7. Independent Vercel configs (site, admin, api) & Admin PWA manifest/SW validated");

  console.log("\nALL ETAPA 06B VERIFICATIONS PASSED.");
}

run().catch((err) => {
  console.error("[FAIL] Etapa 06B verification failed:", err);
  process.exit(1);
});
