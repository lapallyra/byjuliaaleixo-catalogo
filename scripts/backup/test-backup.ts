import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ALL_KNOWN_ROOT_COLLECTIONS,
  BACKUP_TAB_LEGACY_COLLECTIONS,
  OFFICIAL_FIREBASE_CONFIG,
} from "./collections.js";
import type { BackupArtifactEntry, BackupManifest } from "./export-firebase.js";
import {
  assertSafeRelativePath,
  deserializeFirestoreValue,
  serializeFirestoreValue,
  sha256File,
  shouldIncludeForIncremental,
  type SerializedDocRecord,
} from "./serializer.js";
import { verifyBackupDirectory } from "./verify-backup.js";

async function writeNdjsonWithArtifact(
  baseDir: string,
  relPath: string,
  kind: BackupArtifactEntry["kind"],
  rows: unknown[]
): Promise<BackupArtifactEntry> {
  const abs = path.join(baseDir, relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const content = rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
  fs.writeFileSync(abs, content, "utf8");
  const { sha256, sizeBytes } = await sha256File(abs);
  return { relativePath: relPath, kind, count: rows.length, sizeBytes, sha256 };
}

async function runTests() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lapallyra-backup-test-"));
  let passed = 0;

  try {
    // 1. Cobertura completa das coleções
    for (const legacyCol of BACKUP_TAB_LEGACY_COLLECTIONS) {
      assert.ok(
        (ALL_KNOWN_ROOT_COLLECTIONS as readonly string[]).includes(legacyCol),
        `Coleção legada ausente: ${legacyCol}`
      );
    }
    for (const critical of [
      "personalization_files",
      "telegram_dedup",
      "payment_settlements",
      "payment_reconciliation_pending",
      "sku_counters",
      "audit_logs",
      "equipamentos",
      "componentes",
      "trackable_links",
      "customer_completion_tokens",
    ]) {
      assert.ok(
        (ALL_KNOWN_ROOT_COLLECTIONS as readonly string[]).includes(critical),
        `Coleção crítica ausente: ${critical}`
      );
    }
    passed++;

    // 2. Serialização lossless de tipos do Firestore
    const sample = {
      name: "Caneca Ágata ✨",
      ts: { seconds: 1700000000, nanoseconds: 123000000, toDate: () => new Date(1700000000123) },
      geo: { latitude: -23.55, longitude: -46.63 },
      bytes: Buffer.from("PNG_HEADER"),
      ref: { path: "customers/c1", id: "c1", firestore: {} },
      nanVal: NaN,
      infVal: Infinity,
      negZero: -0,
    };
    const serialized = serializeFirestoreValue(sample) as Record<string, any>;
    assert.equal(serialized.ts.__fsType, "timestamp");
    assert.equal(serialized.geo.__fsType, "geopoint");
    assert.equal(serialized.bytes.__fsType, "bytes");
    assert.equal(serialized.ref.__fsType, "reference");
    assert.equal(serialized.nanVal.__fsType, "number");
    assert.equal(serialized.infVal.__fsType, "number");
    assert.equal(serialized.negZero.__fsType, "number");
    const restored = deserializeFirestoreValue(serialized) as Record<string, any>;
    assert.ok(Number.isNaN(restored.nanVal));
    assert.equal(restored.infVal, Infinity);
    assert.ok(Object.is(restored.negZero, -0));
    assert.ok(Buffer.isBuffer(restored.bytes));
    assert.equal(restored.bytes.toString("utf8"), "PNG_HEADER");
    passed++;

    // 3. Proteção contra path traversal
    assert.throws(() => assertSafeRelativePath("../../etc/passwd"));
    assert.throws(() => assertSafeRelativePath("storage/../../secret.txt"));
    assert.throws(() => assertSafeRelativePath("valid\0evil.png"));
    assert.equal(assertSafeRelativePath("sales_personalization/private/pf_123.png"), "sales_personalization/private/pf_123.png");
    passed++;

    // 4. Filtro incremental por watermark
    const oldRec: SerializedDocRecord = {
      path: "orders/o1",
      collection: "orders",
      id: "o1",
      parentPath: null,
      subcollection: null,
      createTime: "2026-01-01T00:00:00.000Z",
      updateTime: "2026-01-02T00:00:00.000Z",
      data: {},
    };
    const newRec: SerializedDocRecord = {
      ...oldRec,
      path: "orders/o2",
      id: "o2",
      updateTime: "2026-06-01T00:00:00.000Z",
    };
    const sinceMs = Date.parse("2026-03-01T00:00:00.000Z");
    assert.equal(shouldIncludeForIncremental(oldRec, sinceMs), false);
    assert.equal(shouldIncludeForIncremental(newRec, sinceMs), true);
    passed++;

    // 5. Cenário íntegro completo (incluindo departamentos PJ com mesmo CNPJ e marcas históricas)
    const validDir = path.join(tmpRoot, "valid");
    fs.mkdirSync(validDir, { recursive: true });
    const pfId = "pf_0123456789abcdef0123456789abcdef";
    const syntheticEmail = "cliente.secreto@exemplo.test";
    const syntheticCnpj = "12.345.678/0001-99";
    const syntheticToken = "TOKEN_SECRETO_XYZ_999";

    const customersRows: SerializedDocRecord[] = [
      {
        path: "customers/pj_rh",
        collection: "customers",
        id: "pj_rh",
        parentPath: null,
        subcollection: null,
        createTime: "2026-01-01T00:00:00.000Z",
        updateTime: "2026-01-01T00:00:00.000Z",
        data: { companyId: "madrinha", cpfCnpj: syntheticCnpj, department: "RH", email: syntheticEmail },
      },
      {
        path: "customers/pj_mkt",
        collection: "customers",
        id: "pj_mkt",
        parentPath: null,
        subcollection: null,
        createTime: "2026-01-01T00:00:00.000Z",
        updateTime: "2026-01-01T00:00:00.000Z",
        data: { companyId: "pallyra", cpfCnpj: syntheticCnpj, department: "Marketing", email: syntheticEmail },
      },
    ];
    const ordersRows: SerializedDocRecord[] = [
      {
        path: "orders/ord_1",
        collection: "orders",
        id: "ord_1",
        parentPath: null,
        subcollection: null,
        createTime: "2026-01-02T00:00:00.000Z",
        updateTime: "2026-01-02T00:00:00.000Z",
        data: {
          companyId: "madrinha",
          customerId: "pj_rh",
          reviewToken: syntheticToken,
          items: [{ personalizationValues: { arte: pfId } }],
        },
      },
    ];
    const versionsRows: SerializedDocRecord[] = [
      {
        path: "orders/ord_1/versions/v1",
        collection: "orders",
        id: "v1",
        parentPath: "orders/ord_1",
        subcollection: "versions",
        createTime: "2026-01-02T00:00:00.000Z",
        updateTime: "2026-01-02T00:00:00.000Z",
        data: { version: 1 },
      },
    ];
    const pfRows: SerializedDocRecord[] = [
      {
        path: `personalization_files/${pfId}`,
        collection: "personalization_files",
        id: pfId,
        parentPath: null,
        subcollection: null,
        createTime: "2026-01-02T00:00:00.000Z",
        updateTime: "2026-01-02T00:00:00.000Z",
        data: { contentType: "image/png" },
      },
    ];

    const objRel = "storage/objects/sales_personalization/private/pf_test.png";
    const objAbs = path.join(validDir, objRel);
    fs.mkdirSync(path.dirname(objAbs), { recursive: true });
    fs.writeFileSync(objAbs, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const objDigest = await sha256File(objAbs);

    const artifacts: BackupArtifactEntry[] = [
      await writeNdjsonWithArtifact(validDir, "firestore/customers.ndjson", "firestore", customersRows),
      await writeNdjsonWithArtifact(validDir, "firestore/orders.ndjson", "firestore", ordersRows),
      await writeNdjsonWithArtifact(validDir, "firestore_subcollections/orders__versions.ndjson", "firestore_subcollection", versionsRows),
      await writeNdjsonWithArtifact(validDir, "firestore/personalization_files.ndjson", "firestore", pfRows),
      { relativePath: objRel, kind: "storage_object", sizeBytes: objDigest.sizeBytes, sha256: objDigest.sha256 },
      await writeNdjsonWithArtifact(validDir, "storage/metadata.ndjson", "storage_metadata", [
        { name: "sales_personalization/private/pf_test.png", localRelativePath: objRel },
      ]),
    ];

    const manifest: BackupManifest = {
      schemaVersion: 1,
      backupId: "bkp_test_valid",
      mode: "full",
      referenceTimestampUtc: "2026-12-30T00:00:00.000Z",
      completedAtUtc: "2026-12-30T00:01:00.000Z",
      incrementalSinceUtc: null,
      source: { ...OFFICIAL_FIREBASE_CONFIG },
      git: { available: false },
      summary: {
        firestoreCollectionsCount: 3,
        firestoreDocumentsTotal: 4,
        firestoreSubcollectionsCount: 1,
        firestoreSubdocumentsTotal: 1,
        storageObjectsCount: 1,
        storageTotalBytes: objDigest.sizeBytes,
        authUsersCount: 0,
        configFilesCount: 0,
        errorsCount: 0,
      },
      collectionCounts: { customers: 2, orders: 1, personalization_files: 1 },
      subcollectionCounts: { orders__versions: 1 },
      artifacts,
      warnings: [],
    };
    fs.writeFileSync(path.join(validDir, "manifest.json"), JSON.stringify(manifest, null, 2));

    const validReport = await verifyBackupDirectory(validDir);
    assert.equal(validReport.passed, true, `Esperava backup válido, erros: ${validReport.errors.join("; ")}`);
    assert.equal(validReport.stats.pjSharedCnpjGroups, 1);
    assert.equal(validReport.stats.pjMissingDepartmentWarnings, 0);
    assert.equal(validReport.stats.companyIdDistribution.madrinha, 2);
    assert.equal(validReport.stats.companyIdDistribution.pallyra, 1);

    // Zero vazamento de PII / tokens no verification-report.json
    const reportJson = fs.readFileSync(path.join(validDir, "verification-report.json"), "utf8");
    assert.ok(!reportJson.includes(syntheticEmail), "Email vazou no relatório!");
    assert.ok(!reportJson.includes(syntheticCnpj), "CNPJ vazou no relatório!");
    assert.ok(!reportJson.includes(syntheticToken), "Token vazou no relatório!");
    passed++;

    // 6. Detecção de corrupção de arquivo (checksum divergente)
    fs.appendFileSync(objAbs, Buffer.from([0x00]));
    const corruptReport = await verifyBackupDirectory(validDir);
    assert.equal(corruptReport.passed, false);
    assert.equal(corruptReport.stats.corruptedArtifacts, 1);
    passed++;

    // 7. Detecção de duplicidade e referência quebrada
    const badDir = path.join(tmpRoot, "bad");
    fs.mkdirSync(badDir, { recursive: true });
    const badOrders: SerializedDocRecord[] = [
      { ...ordersRows[0], data: { companyId: "madrinha", customerId: "cliente_inexistente" } },
      { ...ordersRows[0] }, // duplicate path orders/ord_1
    ];
    const badArtifacts: BackupArtifactEntry[] = [
      await writeNdjsonWithArtifact(badDir, "firestore/customers.ndjson", "firestore", customersRows),
      await writeNdjsonWithArtifact(badDir, "firestore/orders.ndjson", "firestore", badOrders),
      await writeNdjsonWithArtifact(badDir, "firestore_subcollections/orders__versions.ndjson", "firestore_subcollection", [
        { ...versionsRows[0], parentPath: "orders/ord_fantasma" },
      ]),
    ];
    fs.writeFileSync(
      path.join(badDir, "manifest.json"),
      JSON.stringify({ ...manifest, backupId: "bkp_test_bad", artifacts: badArtifacts }, null, 2)
    );
    const badReport = await verifyBackupDirectory(badDir);
    assert.equal(badReport.passed, false);
    assert.equal(badReport.stats.duplicatePaths, 1);
    assert.equal(badReport.stats.brokenReferences, 2); // customerId + order_version órfã
    passed++;

    console.log(`✅ TESTES CONTROLADOS DE BACKUP CONCLUÍDOS: ${passed}/7 suítes passaram.`);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error("❌ Falha nos testes controlados de backup:", err);
  process.exit(1);
});
