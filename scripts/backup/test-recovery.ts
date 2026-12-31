import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { OFFICIAL_FIREBASE_CONFIG } from "./collections.js";
import type { BackupArtifactEntry, BackupManifest } from "./export-firebase.js";
import { reconcileBackups } from "./reconcile-backup.js";
import { assertIsolatedTarget, restoreToIsolatedLocalDir } from "./restore-isolated.js";
import { sha256File, type SerializedDocRecord } from "./serializer.js";

async function writeArtifact(
  baseDir: string,
  relPath: string,
  kind: BackupArtifactEntry["kind"],
  rows: unknown[]
): Promise<BackupArtifactEntry> {
  const abs = path.join(baseDir, relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, rows.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
  const { sha256, sizeBytes } = await sha256File(abs);
  return { relativePath: relPath, kind, count: rows.length, sizeBytes, sha256 };
}

async function writeRawArtifact(
  baseDir: string,
  relPath: string,
  kind: BackupArtifactEntry["kind"],
  data: Buffer
): Promise<BackupArtifactEntry> {
  const abs = path.join(baseDir, relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, data);
  const { sha256, sizeBytes } = await sha256File(abs);
  return { relativePath: relPath, kind, sizeBytes, sha256 };
}

function buildManifest(
  backupId: string,
  refUtc: string,
  artifacts: BackupArtifactEntry[],
  mode: "full" | "incremental" = "full"
): BackupManifest {
  return {
    schemaVersion: 1,
    backupId,
    mode,
    referenceTimestampUtc: refUtc,
    completedAtUtc: refUtc,
    incrementalSinceUtc: mode === "incremental" ? "2026-12-29T00:00:00.000Z" : null,
    source: { ...OFFICIAL_FIREBASE_CONFIG },
    git: { available: false },
    summary: {
      firestoreCollectionsCount: 0,
      firestoreDocumentsTotal: 0,
      firestoreSubcollectionsCount: 0,
      firestoreSubdocumentsTotal: 0,
      storageObjectsCount: 0,
      storageTotalBytes: 0,
      authUsersCount: 0,
      configFilesCount: 0,
      errorsCount: 0,
    },
    collectionCounts: {},
    subcollectionCounts: {},
    artifacts,
    warnings: [],
  };
}

async function runTests() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lapallyra-recovery-test-"));
  let passed = 0;

  try {
    // 1. Trava obrigatória contra restauração em produção
    assert.throws(() => assertIsolatedTarget({ projectId: OFFICIAL_FIREBASE_CONFIG.projectId }));
    assert.throws(() => assertIsolatedTarget({ firestoreDatabaseId: OFFICIAL_FIREBASE_CONFIG.firestoreDatabaseId }));
    assert.throws(() => assertIsolatedTarget({ storageBucket: OFFICIAL_FIREBASE_CONFIG.storageBucket }));
    assert.doesNotThrow(() =>
      assertIsolatedTarget({
        projectId: "lapallyra-staging-isolated",
        firestoreDatabaseId: "staging-db",
        storageBucket: "lapallyra-staging-isolated.appspot.com",
      })
    );
    passed++;

    // Dados sintéticos realistas (sem PII real)
    const piiEmail = "privado.pj@empresa.test";
    const piiCnpj = "98.765.432/0001-10";
    const secretToken = "TOK_PRIVADO_ROLLBACK_777";
    const pfId = "pf_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

    const baseDir = path.join(tmpRoot, "baseline");
    const restoreDir = path.join(tmpRoot, "restored");
    const compDir = path.join(tmpRoot, "comparison");
    const pngRel = `storage/objects/sales_personalization/private/${pfId}.png`;

    const customers: SerializedDocRecord[] = [
      {
        path: "customers/pj_rh",
        collection: "customers",
        id: "pj_rh",
        parentPath: null,
        subcollection: null,
        createTime: "2026-10-01T10:00:00.000Z",
        updateTime: "2026-10-01T10:00:00.000Z",
        data: { companyId: "madrinha", cpfCnpj: piiCnpj, department: "RH", email: piiEmail },
      },
      {
        path: "customers/pj_comercial",
        collection: "customers",
        id: "pj_comercial",
        parentPath: null,
        subcollection: null,
        createTime: "2026-10-02T10:00:00.000Z",
        updateTime: "2026-10-02T10:00:00.000Z",
        data: { companyId: "guennita", cpfCnpj: piiCnpj, department: "Comercial", email: piiEmail },
      },
      {
        path: "customers/legacy_no_ts",
        collection: "customers",
        id: "legacy_no_ts",
        parentPath: null,
        subcollection: null,
        createTime: null,
        updateTime: null,
        data: { companyId: "tuttymimo", name: "Legado" },
      },
    ];

    const orders: SerializedDocRecord[] = [
      {
        path: "orders/MD-1001",
        collection: "orders",
        id: "MD-1001",
        parentPath: null,
        subcollection: null,
        createTime: "2026-11-01T10:00:00.000Z",
        updateTime: "2026-11-01T10:00:00.000Z",
        data: {
          companyId: "madrinha",
          customerId: "pj_rh",
          total: 259.9,
          reviewToken: secretToken,
          items: [{ personalizationValues: { arte: pfId } }],
        },
      },
      {
        path: "orders/MD-DELETED",
        collection: "orders",
        id: "MD-DELETED",
        parentPath: null,
        subcollection: null,
        createTime: "2026-11-02T10:00:00.000Z",
        updateTime: "2026-11-02T10:00:00.000Z",
        data: { companyId: "mimada", customerId: "pj_comercial", total: 99.0 },
      },
    ];

    const versions: SerializedDocRecord[] = [
      {
        path: "orders/MD-1001/versions/v1",
        collection: "orders",
        id: "v1",
        parentPath: "orders/MD-1001",
        subcollection: "versions",
        createTime: "2026-11-01T10:05:00.000Z",
        updateTime: "2026-11-01T10:05:00.000Z",
        data: { version: 1 },
      },
    ];

    const finance: SerializedDocRecord[] = [
      {
        path: "finance/fin_1",
        collection: "finance",
        id: "fin_1",
        parentPath: null,
        subcollection: null,
        createTime: "2026-11-01T12:00:00.000Z",
        updateTime: "2026-11-01T12:00:00.000Z",
        data: { companyId: "madrinha", amount: 259.9, orderId: "MD-1001" },
      },
    ];

    const settlements: SerializedDocRecord[] = [
      {
        path: "payment_settlements/mp_9001",
        collection: "payment_settlements",
        id: "mp_9001",
        parentPath: null,
        subcollection: null,
        createTime: "2026-11-01T12:01:00.000Z",
        updateTime: "2026-11-01T12:01:00.000Z",
        data: { orderId: "MD-1001", amount: 259.9 },
      },
    ];

    const reconPending: SerializedDocRecord[] = [
      {
        path: "payment_reconciliation_pending/mp_9002",
        collection: "payment_reconciliation_pending",
        id: "mp_9002",
        parentPath: null,
        subcollection: null,
        createTime: "2026-11-01T12:02:00.000Z",
        updateTime: "2026-11-01T12:02:00.000Z",
        data: { orderId: "MD-1001", status: "pending_review", code: "amount_overpaid" },
      },
    ];

    const pfDocs: SerializedDocRecord[] = [
      {
        path: `personalization_files/${pfId}`,
        collection: "personalization_files",
        id: pfId,
        parentPath: null,
        subcollection: null,
        createTime: "2026-11-01T09:50:00.000Z",
        updateTime: "2026-11-01T09:50:00.000Z",
        data: { contentType: "image/png" },
      },
    ];

    const skuCounters: SerializedDocRecord[] = [
      {
        path: "sku_counters/PRD",
        collection: "sku_counters",
        id: "PRD",
        parentPath: null,
        subcollection: null,
        createTime: "2026-10-01T00:00:00.000Z",
        updateTime: "2026-11-01T00:00:00.000Z",
        data: { prefix: "PRD", lastSequence: 42 },
      },
    ];

    const pngArt = await writeRawArtifact(baseDir, pngRel, "storage_object", pngBytes);
    const baseArtifacts: BackupArtifactEntry[] = [
      await writeArtifact(baseDir, "firestore/customers.ndjson", "firestore", customers),
      await writeArtifact(baseDir, "firestore/orders.ndjson", "firestore", orders),
      await writeArtifact(baseDir, "firestore_subcollections/orders__versions.ndjson", "firestore_subcollection", versions),
      await writeArtifact(baseDir, "firestore/finance.ndjson", "firestore", finance),
      await writeArtifact(baseDir, "firestore/payment_settlements.ndjson", "firestore", settlements),
      await writeArtifact(baseDir, "firestore/payment_reconciliation_pending.ndjson", "firestore", reconPending),
      await writeArtifact(baseDir, "firestore/personalization_files.ndjson", "firestore", pfDocs),
      await writeArtifact(baseDir, "firestore/sku_counters.ndjson", "firestore", skuCounters),
      pngArt,
      await writeArtifact(baseDir, "storage/metadata.ndjson", "storage_metadata", [
        { name: `sales_personalization/private/${pfId}.png`, localRelativePath: pngRel, sizeBytes: pngArt.sizeBytes, contentType: "image/png", sha256: pngArt.sha256 },
      ]),
      await writeArtifact(baseDir, "auth/users.ndjson", "auth", [
        { uid: "uid_admin_01", email: piiEmail, emailVerified: true, providers: [{ providerId: "google.com" }] },
      ]),
      await writeRawArtifact(baseDir, "config/firestore.rules", "config", Buffer.from("rules_version = '2';\n")),
      await writeRawArtifact(baseDir, "config/storage.rules", "config", Buffer.from("rules_version = '2';\n")),
    ];
    fs.writeFileSync(
      path.join(baseDir, "manifest.json"),
      JSON.stringify(buildManifest("bkp_base", "2026-12-30T10:00:00.000Z", baseArtifacts), null, 2)
    );

    // 2. Recuperação isolada completa (financeiro, PJ distintos, subcoleção, PNG privado, Auth, configs)
    const restoreReport = await restoreToIsolatedLocalDir(baseDir, restoreDir);
    assert.equal(restoreReport.passed, true, `Restore falhou: ${restoreReport.errors.join("; ")}`);
    assert.equal(restoreReport.stats.pjDepartmentsPreserved, 2);
    assert.equal(restoreReport.stats.financialRecordsRestored, 3); // finance + settlement + recon_pending
    assert.equal(restoreReport.stats.firestoreSubdocsRestored, 1);
    assert.equal(restoreReport.stats.storageObjectsRestored, 1);
    assert.equal(restoreReport.stats.authUsersRestored, 1);
    assert.equal(restoreReport.stats.configFilesRestored, 2);

    // Verifica preservação byte-a-byte do cabeçalho PNG (transparência preservada)
    const restoredPng = fs.readFileSync(path.join(restoreDir, pngRel));
    assert.deepEqual(restoredPng, pngBytes);
    passed++;

    // 3. Zero vazamento de PII no relatório de recuperação
    const restoreJson = fs.readFileSync(path.join(restoreDir, "restore-validation-report.json"), "utf8");
    assert.ok(!restoreJson.includes(piiEmail));
    assert.ok(!restoreJson.includes(piiCnpj));
    assert.ok(!restoreJson.includes(secretToken));
    passed++;

    // 4. Conciliação completa: sem timestamp, exclusão pós-export, re-vínculo, Storage alterado e pedido pós-corte (rollback)
    const modifiedPng = Buffer.concat([pngBytes, Buffer.from([0x01, 0x02])]);
    const compPngArt = await writeRawArtifact(compDir, pngRel, "storage_object", modifiedPng);
    const compOrders: SerializedDocRecord[] = [
      { ...orders[0], updateTime: "2026-12-30T11:00:00.000Z", data: { ...orders[0].data, customerId: "pj_comercial" } }, // relinked
      {
        path: "orders/MD-POST-CUTOFF",
        collection: "orders",
        id: "MD-POST-CUTOFF",
        parentPath: null,
        subcollection: null,
        createTime: "2026-12-30T11:30:00.000Z",
        updateTime: "2026-12-30T11:30:00.000Z",
        data: { companyId: "pallyra", customerId: "pj_rh", total: 420.0 },
      }, // created during transition -> must be saved on rollback!
    ];
    const compSettlements: SerializedDocRecord[] = [
      ...settlements,
      {
        path: "payment_settlements/mp_9999",
        collection: "payment_settlements",
        id: "mp_9999",
        parentPath: null,
        subcollection: null,
        createTime: "2026-12-30T11:35:00.000Z",
        updateTime: "2026-12-30T11:35:00.000Z",
        data: { orderId: "MD-POST-CUTOFF", amount: 420.0 },
      },
    ];
    const compArtifacts: BackupArtifactEntry[] = [
      await writeArtifact(compDir, "firestore/customers.ndjson", "firestore", customers),
      await writeArtifact(compDir, "firestore/orders.ndjson", "firestore", compOrders),
      await writeArtifact(compDir, "firestore_subcollections/orders__versions.ndjson", "firestore_subcollection", versions),
      await writeArtifact(compDir, "firestore/finance.ndjson", "firestore", finance),
      await writeArtifact(compDir, "firestore/payment_settlements.ndjson", "firestore", compSettlements),
      await writeArtifact(compDir, "firestore/payment_reconciliation_pending.ndjson", "firestore", reconPending),
      await writeArtifact(compDir, "firestore/personalization_files.ndjson", "firestore", pfDocs),
      await writeArtifact(compDir, "firestore/sku_counters.ndjson", "firestore", skuCounters),
      compPngArt,
      await writeArtifact(compDir, "storage/metadata.ndjson", "storage_metadata", [
        { name: `sales_personalization/private/${pfId}.png`, localRelativePath: pngRel, sizeBytes: compPngArt.sizeBytes, contentType: "image/png", sha256: compPngArt.sha256 },
      ]),
    ];
    fs.writeFileSync(
      path.join(compDir, "manifest.json"),
      JSON.stringify(buildManifest("bkp_comp", "2026-12-30T12:00:00.000Z", compArtifacts), null, 2)
    );

    const recon = await reconcileBackups(baseDir, compDir, {
      isIncrementalDeltaOnly: false,
      cutoffUtc: "2026-12-30T10:00:00.000Z",
      outputReportPath: path.join(compDir, "reconciliation-report.json"),
    });
    assert.equal(recon.passed, true);
    assert.equal(recon.stats.missingTimestampDocs, 1); // customers/legacy_no_ts
    assert.equal(recon.stats.deletedDocs, 1); // orders/MD-DELETED
    assert.deepEqual(recon.deletedDocPaths, ["orders/MD-DELETED"]);
    assert.equal(recon.stats.movedOrRelinkedDocs, 1); // MD-1001 customerId changed
    assert.equal(recon.stats.storageModified, 1); // PNG changed
    assert.equal(recon.stats.postCutoffNewOrdersOrPayments, 3); // MD-1001 updated, MD-POST-CUTOFF new, mp_9999 new
    passed++;

    // 5. Detecção de backup corrompido na restauração
    fs.appendFileSync(path.join(baseDir, pngRel), Buffer.from([0xff]));
    const corruptRestore = await restoreToIsolatedLocalDir(baseDir, path.join(tmpRoot, "restored-bad"));
    assert.equal(corruptRestore.passed, false);
    passed++;

    console.log(`✅ TESTES DE RECUPERAÇÃO E ROLLBACK CONCLUÍDOS: ${passed}/5 suítes passaram.`);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error("❌ Falha nos testes de recuperação:", err);
  process.exit(1);
});
