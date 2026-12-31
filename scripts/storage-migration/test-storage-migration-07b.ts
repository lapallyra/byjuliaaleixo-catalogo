import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq, sql } from "drizzle-orm";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import * as schema from "../../apps/api/src/db/schema.js";
import {
  LEGACY_STORAGE_MAPPING_COLLECTION,
  lookupLegacyStorageMappingInDb,
  resolveLegacyStorageReference,
} from "../../apps/api/src/services/storageMigrationCompatService.js";
import { safeResolveInside, sha256Buffer } from "../backup/serializer.js";
import { runFirestoreToPostgresMigration } from "../migration/importer.js";
import { generateSyntheticBackup } from "../migration/synthetic-dataset.js";
import {
  LocalFilesystemSupabaseAdapter,
  assertSafeSupabaseStagingConfig,
} from "./adapters.js";
import {
  applySyntheticStorageOverlay,
  createValidRgbaPng,
} from "./binary-fixtures.js";
import {
  OFFICIAL_FIREBASE_STORAGE_BUCKET,
  buildLegacyFirebaseUrls,
} from "./classifier.js";
import {
  StorageMigrationSimulatedCrashError,
  runStorageMigration,
} from "./migrator.js";
import { updatePostgresStorageReferences } from "./reference-updater.js";

async function applyAllMigrations(client: PGlite): Promise<void> {
  const drizzleDir = path.resolve("drizzle");
  const files = fs
    .readdirSync(drizzleDir)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort();
  for (const f of files) {
    await client.exec(fs.readFileSync(path.join(drizzleDir, f), "utf8"));
  }
}

async function main(): Promise<void> {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lapallyra-07b-test-"));
  const backupDir = path.join(tmpRoot, "backup");
  const reportDir = path.join(tmpRoot, "reports-primary");
  const bucketDir = path.join(tmpRoot, "buckets-primary");

  const pglite = new PGlite();
  await applyAllMigrations(pglite);
  const db = drizzlePglite(pglite, { schema });

  const passedTests: string[] = [];

  try {
    // Setup base Etapa 07A + overlay binário Etapa 07B
    await generateSyntheticBackup(backupDir);
    await runFirestoreToPostgresMigration(db, {
      mode: "synthetic",
      backupDir,
      reportDir: path.join(tmpRoot, "reports-07a"),
    });

    const fixture = await applySyntheticStorageOverlay({
      backupDir,
      db,
      includeCorruptedFixtures: true,
    });

    // -------------------------------------------------------------------------
    // TESTE 1: Migração integral, classificação nos 4 buckets e integridade byte a byte
    // -------------------------------------------------------------------------
    const adapter = new LocalFilesystemSupabaseAdapter({ rootDir: bucketDir });
    const manifest = await runStorageMigration(
      {
        mode: "synthetic",
        backupDir,
        reportDir,
        adapter,
        db,
        updateDatabaseReferences: true,
        verifyPostUploadBytes: true,
      },
      updatePostgresStorageReferences
    );

    assert.equal(manifest.summary.totalMetadataEntriesRead, 28, "Deve ler 28 entradas (24 válidas + 4 corrompidas)");
    assert.equal(manifest.summary.totalMigratedObjects, 24, "Deve migrar 24 objetos válidos");
    assert.equal(manifest.summary.totalUploaded, 23, "Deve fazer 23 uploads físicos (1 deduplicado por SHA-256)");
    assert.equal(manifest.summary.totalDeduplicatedAliases, 1, "Deve deduplicar 1 alias idêntico");
    assert.equal(manifest.summary.totalQuarantined, 4, "Deve isolar 4 arquivos corrompidos/inválidos em quarentena");
    assert.equal(manifest.summary.postUploadIntegrityVerified, 23, "Todos os 23 uploads devem ter readback SHA-256 verificado");
    assert.equal(adapter.uploadCallsCount, 23, "Adaptador deve registrar exatamente 23 chamadas de upload");

    // Conferência dos 4 buckets oficiais
    assert.equal(manifest.buckets["public-catalog"].objectsCount, 9, "public-catalog deve receber 9 mapeamentos");
    assert.equal(manifest.buckets["public-media"].objectsCount, 6, "public-media deve receber 6 mapeamentos");
    assert.equal(manifest.buckets["private-personalization"].objectsCount, 4, "private-personalization deve receber 4 mapeamentos");
    assert.equal(manifest.buckets["private-documents"].objectsCount, 5, "private-documents deve receber 5 mapeamentos");

    const mapByFb = new Map(manifest.mappings.map((m) => [m.firebasePath, m]));

    // Marcas históricas preservadas
    const guennita = mapByFb.get(fixture.keyPaths.legacyGuennitaJpg)!;
    assert.equal(guennita.bucketId, "public-catalog");
    assert.equal(guennita.legacyBrand, "guennita");
    assert.ok(guennita.objectPath.startsWith("products/legacy/guennita/"));
    assert.equal(guennita.dimensions, "800x600");

    const mimada = mapByFb.get(fixture.keyPaths.legacyMimadaWebp)!;
    assert.equal(mimada.bucketId, "public-catalog");
    assert.equal(mimada.legacyBrand, "mimada");
    assert.equal(mimada.mime, "image/webp");
    assert.equal(mimada.hasAlpha, true, "WebP VP8X deve preservar detecção de canal alfa");
    assert.equal(mimada.dimensions, "320x240");

    const pallyra = mapByFb.get(fixture.keyPaths.legacyPallyraTrnsPng)!;
    assert.equal(pallyra.bucketId, "public-catalog");
    assert.equal(pallyra.legacyBrand, "pallyra");
    assert.equal(pallyra.hasAlpha, true, "PNG indexado com tRNS deve preservar detecção de transparência");
    assert.equal(pallyra.dimensions, "96x96");

    // PDF institucional público vs PDF privado
    const instPdf = mapByFb.get(fixture.keyPaths.institutionalPdf)!;
    assert.equal(instPdf.bucketId, "public-media");
    assert.equal(instPdf.isPrivate, false);
    assert.ok(instPdf.objectPath.startsWith("institutional/"));
    assert.ok(instPdf.publicUrl && instPdf.publicUrl.includes("/public/public-media/"));

    const receiptPdf = mapByFb.get(fixture.keyPaths.receiptPdf)!;
    assert.equal(receiptPdf.bucketId, "private-documents");
    assert.equal(receiptPdf.isPrivate, true);
    assert.equal(receiptPdf.publicUrl, null, "PDF privado nunca pode ter publicUrl");

    // PIX legado sem extensão -> recebe .png automaticamente
    const pixLegacy = mapByFb.get(fixture.keyPaths.legacyPixNoExt)!;
    assert.equal(pixLegacy.bucketId, "private-documents");
    assert.equal(pixLegacy.objectPath, "pix/1779211108135.png");
    assert.equal(pixLegacy.mime, "image/png");
    assert.equal(pixLegacy.isPrivate, true);

    passedTests.push("1. Classificação nos 4 buckets oficiais + marcas históricas + PIX sem extensão");

    // -------------------------------------------------------------------------
    // TESTE 2: Integridade byte a byte (Buffer.compare === 0) e transparência PNG/WebP
    // -------------------------------------------------------------------------
    for (const m of manifest.mappings) {
      const originalBuf = fixture.originalBuffersByPath.get(m.firebasePath);
      assert.ok(originalBuf, `Buffer original deve existir para ${m.firebasePath}`);
      const storedBuf = await adapter.readObjectBytes(m.bucketId, m.objectPath);
      assert.equal(
        Buffer.compare(originalBuf, storedBuf),
        0,
        `Bytes migrados devem ser 100% idênticos aos originais para ${m.firebasePath}`
      );
      assert.equal(sha256Buffer(storedBuf), m.sha256);
    }

    const productPng = mapByFb.get(fixture.keyPaths.productPngAlpha)!;
    assert.equal(productPng.mime, "image/png");
    assert.equal(productPng.hasAlpha, true);
    assert.equal(productPng.preservesAlpha, true);
    assert.equal(productPng.dimensions, "128x128");
    assert.ok(manifest.summary.pngWithAlphaPreserved >= 10, "Todos os PNGs com transparência devem ser preservados");
    assert.ok(manifest.summary.webpWithAlphaPreserved >= 3, "Todos os WebPs com alfa devem ser preservados");

    passedTests.push("2. Integridade byte a byte (SHA-256 + Buffer.compare) e preservação de canal alfa PNG/WebP");

    // -------------------------------------------------------------------------
    // TESTE 3: Quarentena de arquivos corrompidos, SVG disfarçado, ausentes e binário inválido
    // -------------------------------------------------------------------------
    assert.ok(fs.existsSync(manifest.divergenceReportPath), "Relatório privado de divergências deve existir");
    const divMode = fs.statSync(manifest.divergenceReportPath).mode & 0o777;
    assert.equal(divMode, 0o600, "Relatório de divergências deve ter permissão privada 0600");

    const divReport = JSON.parse(fs.readFileSync(manifest.divergenceReportPath, "utf8")) as {
      quarantinedCount: number;
      items: Array<{ category: string; firebasePath: string; severity: string }>;
    };
    assert.equal(divReport.quarantinedCount, 4);
    const categoriesByPath = new Map(divReport.items.map((i) => [i.firebasePath, i.category]));
    assert.equal(categoriesByPath.get(fixture.keyPaths.corruptedShaPng), "checksum_mismatch");
    assert.equal(categoriesByPath.get(fixture.keyPaths.disguisedSvgPng), "disallowed_mime");
    assert.equal(categoriesByPath.get(fixture.keyPaths.missingObjectPng), "missing_source_file");
    assert.equal(categoriesByPath.get(fixture.keyPaths.invalidExeBinary), "invalid_magic_bytes");

    assert.equal(mapByFb.has(fixture.keyPaths.corruptedShaPng), false);
    assert.equal(mapByFb.has(fixture.keyPaths.disguisedSvgPng), false);

    passedTests.push("3. Detecção e quarentena privada (0600) de corrupção SHA-256, SVG disfarçado, ausente e EXE");

    // -------------------------------------------------------------------------
    // TESTE 4: Deduplicação de conteúdo idêntico e referências duplicadas no banco
    // -------------------------------------------------------------------------
    const dupAlias = mapByFb.get(fixture.keyPaths.productPngDuplicate)!;
    assert.equal(dupAlias.uploadAction, "deduplicated_alias");
    assert.equal(dupAlias.bucketId, productPng.bucketId);
    assert.equal(dupAlias.objectPath, productPng.objectPath);
    assert.equal(dupAlias.publicUrl, productPng.publicUrl);

    const updatedProducts = await db.select().from(schema.products);
    assert.equal(updatedProducts[0].mainImage, productPng.publicUrl);
    assert.equal(updatedProducts[1].mainImage, productPng.publicUrl);
    assert.equal(updatedProducts[1].galleryImages[0], productPng.publicUrl);

    const dupMedia = await db
      .select()
      .from(schema.mediaFiles)
      .where(eq(schema.mediaFiles.legacyFirebaseId, "media_dup_caneca_07b"));
    assert.equal(dupMedia.length, 1);
    assert.equal(dupMedia[0].storageBucket, "public-catalog");
    assert.equal(dupMedia[0].url, productPng.publicUrl);
    assert.equal(dupMedia[0].dimensions, "128x128");
    assert.equal(dupMedia[0].preservesAlpha, true);

    passedTests.push("4. Deduplicação de binários idênticos e atualização sincronizada de referências duplicadas");

    // -------------------------------------------------------------------------
    // TESTE 5: Integridade relacional PostgreSQL (88 tabelas) e proteção de arquivos privados
    // -------------------------------------------------------------------------
    const tableCountRes = await db.execute(
      sql`SELECT count(*)::int AS total FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
    );
    const totalTables = Number((tableCountRes.rows[0] as { total: number }).total);
    assert.equal(totalTables, 88, "Invariante exato das 88 tabelas PostgreSQL deve ser preservado");

    assert.ok(manifest.referenceUpdate);
    assert.equal(manifest.referenceUpdate.legacyMappingsUpserted, 24);
    assert.ok(manifest.referenceUpdate.totalReferencesUpdated >= 15);
    assert.ok(manifest.referenceUpdate.totalPrivateReferencesProtected >= 2);

    const pfRows = await db.select().from(schema.personalizationFiles);
    assert.equal(pfRows[0].storageBucket, "private-personalization");
    assert.ok(
      pfRows[0].storagePath.endsWith("pf_a1b2c3d4e5f60708090a0b0c0d0e0f10.png"),
      `personalization_files.storagePath esperado com pf_..., obtido: ${pfRows[0].storagePath}`
    );

    const persRows = await db.select().from(schema.orderItemPersonalizations);
    const imagePers = persRows.find((r) => r.fileId === pfRows[0].id);
    assert.ok(imagePers, "Vínculo FK order_item_personalizations.file_id -> personalization_files.id preservado");
    assert.ok(
      imagePers.fileUrlSnapshot?.startsWith("supabase://private-personalization/"),
      "Snapshot de arte privada nunca pode conter URL pública; deve usar URI canônica privada"
    );

    const instRows = await db.select().from(schema.institutionalSettings);
    const updatedInstRow = instRows.find((r) => {
      const p = (r.settingsPayload || {}) as Record<string, unknown>;
      return typeof p.publicCatalogPdfUrl === "string";
    });
    assert.ok(updatedInstRow, "Registro institutional_settings com URLs institucionais deve existir");
    const instPayload = updatedInstRow.settingsPayload as Record<string, string>;
    assert.ok(instPayload.publicCatalogPdfUrl.includes("/public/public-media/institutional/"));
    assert.ok(instPayload.aboutUsPhotoUrl.includes("/public/public-media/branding/sobrenos/"));

    passedTests.push("5. Atualização transacional PostgreSQL (88 tabelas preservadas + FKs + proteção de privados)");

    // -------------------------------------------------------------------------
    // TESTE 6: Compatibilidade de URLs legadas Firebase + Signed URLs autorizadas para privados
    // -------------------------------------------------------------------------
    const dbLookup = (fp: string) => lookupLegacyStorageMappingInDb(db, fp);
    const signingSecret = "test-stage-07b-hmac-secret-key-2026";

    // 6a. URL legada pública -> URL pública Supabase
    const legacyProductUrl = buildLegacyFirebaseUrls(
      fixture.keyPaths.productPngAlpha,
      OFFICIAL_FIREBASE_STORAGE_BUCKET
    )[0];
    const resolvedPublic = await resolveLegacyStorageReference({
      rawUrlOrPath: legacyProductUrl,
      lookup: dbLookup,
      caller: { kind: "anonymous" },
      signingSecret,
    });
    assert.equal(resolvedPublic.matched, true);
    assert.equal(resolvedPublic.accessMode, "public");
    assert.equal(resolvedPublic.url, productPng.publicUrl);

    // 6b. URL legada privada -> bloqueada para anônimo (401) e para outro cliente (403)
    const legacyPrivateCustomerUrl = buildLegacyFirebaseUrls(
      fixture.keyPaths.customerPrivatePng,
      OFFICIAL_FIREBASE_STORAGE_BUCKET
    )[0];

    await assert.rejects(
      () =>
        resolveLegacyStorageReference({
          rawUrlOrPath: legacyPrivateCustomerUrl,
          lookup: dbLookup,
          caller: { kind: "anonymous" },
          signingSecret,
        }),
      /leitura pública|autorização|401/i
    );

    await assert.rejects(
      () =>
        resolveLegacyStorageReference({
          rawUrlOrPath: legacyPrivateCustomerUrl,
          lookup: dbLookup,
          caller: { kind: "customer", uid: "uid-outro-cliente-bloqueado" },
          signingSecret,
        }),
      /Sem autorização|autorização|403/i
    );

    // 6c. Titular legítimo recebe Signed URL temporária assinada
    const resolvedOwner = await resolveLegacyStorageReference({
      rawUrlOrPath: legacyPrivateCustomerUrl,
      lookup: dbLookup,
      caller: { kind: "customer", uid: "uid-cliente-pf-1" },
      expiresInSeconds: 300,
      signingSecret,
    });
    assert.equal(resolvedOwner.matched, true);
    assert.equal(resolvedOwner.accessMode, "signed");
    assert.equal(resolvedOwner.isPrivate, true);
    assert.ok(resolvedOwner.url.includes("token="), "Signed URL deve conter token assinado HMAC");
    assert.ok(resolvedOwner.expiresAt && Date.parse(resolvedOwner.expiresAt) > Date.now());

    // 6d. Staff autorizado (FINANCEIRO) acessa comprovante privado via URL legada Firebase
    const legacyReceiptUrl = buildLegacyFirebaseUrls(
      fixture.keyPaths.receiptPdf,
      OFFICIAL_FIREBASE_STORAGE_BUCKET
    )[1];
    const resolvedStaff = await resolveLegacyStorageReference({
      rawUrlOrPath: legacyReceiptUrl,
      lookup: dbLookup,
      caller: { kind: "staff", uid: "staff-fin-1", staffRole: "FINANCEIRO" },
      expiresInSeconds: 180,
      signingSecret,
    });
    assert.equal(resolvedStaff.matched, true);
    assert.equal(resolvedStaff.accessMode, "signed");
    assert.equal(resolvedStaff.bucketId, "private-documents");
    assert.ok(resolvedStaff.url.includes("token="));

    passedTests.push("6. Compatibilidade de URLs legadas Firebase + autorização RBAC/titularidade + Signed URLs");

    // -------------------------------------------------------------------------
    // TESTE 7: Reexecução idempotente (zero uploads redundantes e zero duplicação no banco)
    // -------------------------------------------------------------------------
    const uploadsBeforeReplay = adapter.uploadCallsCount;
    const replayManifest = await runStorageMigration(
      {
        mode: "synthetic",
        backupDir,
        reportDir,
        adapter,
        db,
        resume: true,
        updateDatabaseReferences: true,
        verifyPostUploadBytes: true,
      },
      updatePostgresStorageReferences
    );
    assert.equal(adapter.uploadCallsCount, uploadsBeforeReplay, "Reexecução idempotente deve fazer 0 novos uploads");
    assert.equal(replayManifest.summary.totalUploaded, 0);
    assert.equal(replayManifest.summary.totalSkippedUnchanged, 23);
    assert.equal(replayManifest.summary.totalDeduplicatedAliases, 1);

    const storageMappingsCount = await db
      .select()
      .from(schema.legacyFirebaseMappings)
      .where(eq(schema.legacyFirebaseMappings.firebaseCollection, LEGACY_STORAGE_MAPPING_COLLECTION));
    assert.equal(storageMappingsCount.length, 24, "Zero duplicação em legacy_firebase_mappings");

    passedTests.push("7. Reexecução idempotente sem duplicação de arquivos ou registros");

    // -------------------------------------------------------------------------
    // TESTE 8: Interrupção controlada no meio da transferência + retomada com --resume
    // -------------------------------------------------------------------------
    const crashBucketDir = path.join(tmpRoot, "buckets-crash");
    const crashReportDir = path.join(tmpRoot, "reports-crash");
    const crashAdapter = new LocalFilesystemSupabaseAdapter({ rootDir: crashBucketDir });

    let crashedAsExpected = false;
    try {
      await runStorageMigration({
        mode: "synthetic",
        backupDir,
        reportDir: crashReportDir,
        adapter: crashAdapter,
        db: null,
        simulateCrashAfterIndex: 7,
      });
    } catch (err) {
      if (err instanceof StorageMigrationSimulatedCrashError) {
        crashedAsExpected = true;
      } else {
        throw err;
      }
    }
    assert.equal(crashedAsExpected, true, "Deve lançar erro de interrupção simulada no índice 7");
    const uploadsBeforeCrash = crashAdapter.uploadCallsCount;
    assert.equal(uploadsBeforeCrash, 7, "Antes do crash (índice 7, incluindo 1 dedup) devem existir 7 uploads físicos");

    const cpAfterCrash = JSON.parse(
      fs.readFileSync(path.join(crashReportDir, "storage-migration-checkpoint.json"), "utf8")
    ) as { status: string; completedPaths: Record<string, unknown> };
    assert.equal(cpAfterCrash.status, "interrupted");
    assert.equal(Object.keys(cpAfterCrash.completedPaths).length, 8);

    const resumedManifest = await runStorageMigration({
      mode: "synthetic",
      backupDir,
      reportDir: crashReportDir,
      adapter: crashAdapter,
      db: null,
      resume: true,
    });
    assert.equal(resumedManifest.resumedFromCheckpoint, true);
    assert.equal(resumedManifest.summary.totalMigratedObjects, 24);
    assert.equal(resumedManifest.summary.totalSkippedUnchanged, 7, "Os 7 arquivos físicos já enviados devem ser pulados na retomada");
    assert.equal(resumedManifest.summary.totalUploaded, 16, "Apenas os 16 restantes devem ser enviados");
    assert.equal(crashAdapter.uploadCallsCount, 23, "Total acumulado entre execução 1 e retomada = exatamente 23");

    passedTests.push("8. Interrupção controlada + retomada segura via checkpoint (--resume)");

    // -------------------------------------------------------------------------
    // TESTE 9: Migração incremental (--since) adicionando apenas arquivo novo
    // -------------------------------------------------------------------------
    const deltaRelPath = "products/lancamento-delta-2026.png";
    const deltaBuf = createValidRgbaPng(100, 100, [212, 175, 55, 195], 77);
    const deltaAbs = safeResolveInside(backupDir, `storage/objects/${deltaRelPath}`);
    fs.mkdirSync(path.dirname(deltaAbs), { recursive: true });
    fs.writeFileSync(deltaAbs, deltaBuf);
    fs.appendFileSync(
      path.join(backupDir, "storage", "metadata.ndjson"),
      JSON.stringify({
        name: deltaRelPath,
        localRelativePath: `storage/objects/${deltaRelPath}`,
        sizeBytes: deltaBuf.length,
        declaredSizeBytes: deltaBuf.length,
        contentType: "image/png",
        timeCreated: "2026-04-01T10:00:00.000Z",
        updated: "2026-04-01T10:00:00.000Z",
        customMetadata: null,
        sha256: sha256Buffer(deltaBuf),
      }) + "\n",
      "utf8"
    );

    const deltaManifest = await runStorageMigration(
      {
        mode: "synthetic",
        backupDir,
        reportDir,
        adapter,
        db,
        sinceUtc: "2026-03-20T00:00:00.000Z",
        updateDatabaseReferences: true,
        verifyPostUploadBytes: true,
      },
      updatePostgresStorageReferences
    );
    assert.equal(deltaManifest.summary.totalMigratedObjects, 1, "Incremental deve migrar apenas o 1 arquivo novo");
    assert.equal(deltaManifest.summary.totalUploaded, 1);
    assert.equal(deltaManifest.summary.filteredOutBySince, 28, "Todos os 28 arquivos anteriores devem ser filtrados por --since");
    assert.equal(adapter.uploadCallsCount, 24);

    const totalMappingsAfterDelta = await db
      .select()
      .from(schema.legacyFirebaseMappings)
      .where(eq(schema.legacyFirebaseMappings.firebaseCollection, LEGACY_STORAGE_MAPPING_COLLECTION));
    assert.equal(totalMappingsAfterDelta.length, 25, "Todos os 25 mapeamentos (24 base + 1 delta) preservados no banco");

    passedTests.push("9. Migração incremental (--since) preservando histórico completo de mapeamentos");

    // -------------------------------------------------------------------------
    // TESTE 10: Bloqueios de segurança de staging remoto
    // -------------------------------------------------------------------------
    assert.throws(
      () =>
        assertSafeSupabaseStagingConfig({
          supabaseUrl: "https://staging-proj.supabase.co",
          serviceRoleKey: "service-role-key",
          confirmStaging: false,
          dryRun: false,
        }),
      /--confirm-staging/
    );
    assert.throws(
      () =>
        assertSafeSupabaseStagingConfig({
          supabaseUrl: "http://insecure-staging.supabase.co",
          serviceRoleKey: "service-role-key",
          confirmStaging: true,
          dryRun: false,
        }),
      /HTTPS/
    );
    assert.throws(
      () =>
        assertSafeSupabaseStagingConfig({
          supabaseUrl: "https://firebasestorage.googleapis.com",
          serviceRoleKey: "service-role-key",
          confirmStaging: true,
          dryRun: false,
        }),
      /Firebase Storage/
    );
    assert.doesNotThrow(() =>
      assertSafeSupabaseStagingConfig({
        supabaseUrl: "https://staging-proj.supabase.co",
        serviceRoleKey: "service-role-key",
        confirmStaging: true,
        dryRun: false,
      })
    );

    passedTests.push("10. Bloqueios de segurança staging (HTTPS, --confirm-staging, proteção contra Firebase ativo)");

    console.log("\n=== ETAPA 07B | VALIDAÇÃO INTEGRAL STORAGE MIGRATION ===");
    for (const t of passedTests) {
      console.log(`  [PASS] ${t}`);
    }
    console.log(`\nTotal: ${passedTests.length}/${passedTests.length} suítes aprovadas.\n`);
  } finally {
    await pglite.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("[ETAPA 07B | FALHA NOS TESTES]", err);
  process.exit(1);
});
