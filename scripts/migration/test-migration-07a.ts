import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../../apps/api/src/db/schema.js";
import { ALL_KNOWN_ROOT_COLLECTIONS } from "../backup/collections.js";
import { verifyBackupDirectory } from "../backup/verify-backup.js";
import {
  runFirestoreToPostgresMigration,
  SimulatedMigrationCrashError,
} from "./importer.js";
import { assertSafeStagingConnection } from "./migrate-firestore-to-postgres.js";
import { reconcileMigration } from "./reconciler.js";
import {
  generateSyntheticBackup,
  generateSyntheticIncrementalDeltaBackup,
} from "./synthetic-dataset.js";
import { FIRESTORE_MIGRATION_CATALOG } from "./types.js";

async function createIsolatedPgliteDb() {
  const pglite = new PGlite();
  await pglite.exec("SET TIME ZONE 'America/Sao_Paulo';");
  const db = drizzle(pglite, { schema });
  await migrate(db, { migrationsFolder: path.resolve("drizzle") });
  return { pglite, db };
}

async function runSuite(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "lapallyra-07a-suite-"));
  const fullBackupDir = path.join(workDir, "backup-full");
  const reportDir1 = path.join(workDir, "reports-run1");
  const reportDir2 = path.join(workDir, "reports-replay");
  const reportDirResume = path.join(workDir, "reports-resume");
  const reportDirDelta = path.join(workDir, "reports-delta");

  try {
    // -------------------------------------------------------------------------
    // TESTE 1: Cobertura 100% do catálogo de 51 coleções raiz + 3 subcoleções
    // -------------------------------------------------------------------------
    const catalogSet = new Set<string>(FIRESTORE_MIGRATION_CATALOG.map((c) => c.sourceKey));
    for (const rootCol of ALL_KNOWN_ROOT_COLLECTIONS) {
      assert.ok(catalogSet.has(rootCol), `Coleção raiz ausente no catálogo 07A: ${rootCol}`);
    }
    assert.ok(catalogSet.has("orders/versions"));
    assert.ok(catalogSet.has("trackable_links/events"));
    assert.ok(catalogSet.has("trackable_links/daily_uniques"));
    assert.ok(catalogSet.has("auth/users"));
    assert.ok(catalogSet.has("storage/metadata"));
    const expectedTotalSources = ALL_KNOWN_ROOT_COLLECTIONS.length + 5;
    assert.equal(
      FIRESTORE_MIGRATION_CATALOG.length,
      expectedTotalSources,
      `Catálogo deve conter exatamente ${expectedTotalSources} fontes (${ALL_KNOWN_ROOT_COLLECTIONS.length} raiz + 3 subcoleções + auth + storage).`
    );

    // -------------------------------------------------------------------------
    // TESTE 2: Geração e verificação Etapa 02 do backup sintético
    // -------------------------------------------------------------------------
    await generateSyntheticBackup(fullBackupDir);
    const verifyRes = await verifyBackupDirectory(fullBackupDir);
    assert.equal(verifyRes.stats.missingArtifacts, 0, "Backup sintético não pode ter artefatos ausentes.");
    assert.equal(verifyRes.stats.corruptedArtifacts, 0, "Backup sintético deve ter 100% dos checksums SHA-256 íntegros.");
    assert.equal(verifyRes.stats.invalidJsonLines, 0, "Backup sintético não pode ter linhas NDJSON inválidas.");
    assert.equal(verifyRes.stats.missingStorageObjects, 0, "Objetos de Storage sintéticos devem estar íntegros.");

    // -------------------------------------------------------------------------
    // TESTE 3: Importação transacional completa + Conciliação 100%
    // -------------------------------------------------------------------------
    const env1 = await createIsolatedPgliteDb();
    try {
      const { report: run1 } = await runFirestoreToPostgresMigration(env1.db, {
        mode: "synthetic",
        backupDir: fullBackupDir,
        reportDir: reportDir1,
      });

      assert.equal(run1.backupVerified, true);
      assert.equal(run1.summary.totalSourcesCompleted, expectedTotalSources);
      assert.equal(run1.summary.totalDocumentsQuarantined, 3, "Deve quarentenar os 3 docs corrompidos/órfãos (ord-orphan-999, rev-invalid-rating, fin-invalid-neg).");
      assert.equal(run1.summary.totalWarnings, 2, "Deve emitir 2 warnings (PJ CNPJ+depto duplicado e companyId desconhecido).");
      assert.ok(run1.summary.storageMetadataReferenced >= 2, "Deve enriquecer media_files e personalization_files via storage/metadata.");

      // Validar relatório de inconsistências preservando documentos originais
      const incFile = JSON.parse(fs.readFileSync(run1.inconsistencyReportPath, "utf8")) as {
        totalInconsistencies: number;
        records: Array<{ collection: string; firebaseDocId: string; severity: string; originalDocument: Record<string, unknown> }>;
      };
      assert.equal(incFile.totalInconsistencies, 5);
      const orphanOrderRec = incFile.records.find((r) => r.firebaseDocId === "ord-orphan-999");
      assert.ok(orphanOrderRec, "Pedido órfão deve constar no relatório de conferência.");
      assert.equal(orphanOrderRec.severity, "quarantined");
      assert.equal(orphanOrderRec.originalDocument.orderCode, "MD-ORPHAN-999", "Documento original deve estar preservado integralmente.");

      // Validar precisão de 6 casas decimais em insumos e 2 casas em orders
      const insumoRow = await env1.db.execute(
        sql`SELECT unit_cost::text AS unit_cost FROM "public"."insumos" WHERE code = 'INS-0001'`
      );
      assert.equal((insumoRow.rows[0] as { unit_cost: string }).unit_cost, "8.456789", "Precisão de 6 casas decimais preservada em insumos.unit_cost.");

      // Validar isolamento PJ com mesmo CNPJ (3 registros sob 12345678000199 com department_key distintos)
      const pjRows = await env1.db.execute(
        sql`SELECT department_key FROM "public"."customers" WHERE cpf_cnpj = '12345678000199' ORDER BY department_key`
      );
      assert.equal(pjRows.rows.length, 3, "Todos os 3 cadastros PJ compartilhando CNPJ devem coexistir isoladamente.");
      const distinctDeptKeys = new Set(pjRows.rows.map((r) => (r as { department_key: string }).department_key));
      assert.equal(distinctDeptKeys.size, 3, "Cada cadastro PJ no mesmo CNPJ deve possuir department_key único.");

      // Validar personalizações e links com unidades + arquivo pf_*
      const persLinks = await env1.db.execute(
        sql`SELECT COUNT(*)::int AS cnt FROM "public"."order_personalization_unit_links"`
      );
      assert.equal(Number((persLinks.rows[0] as { cnt: number }).cnt), 5, "3 links coletivos + 2 links selected_units.");

      // Conciliação completa pós-importação
      const recon1 = await reconcileMigration(env1.db, {
        backupDir: fullBackupDir,
        inconsistencyReportPath: run1.inconsistencyReportPath,
        outputReportPath: path.join(reportDir1, "reconciliation-report.json"),
      });
      assert.equal(recon1.passed, true, `Conciliação inicial deve passar 100%: ${JSON.stringify(recon1.collections.filter((c) => !c.matched))}`);
      assert.equal(recon1.summary.collectionsMatched, expectedTotalSources);
      assert.equal(recon1.summary.financialMetricsMatched, recon1.summary.financialMetricsChecked);
      assert.equal(recon1.summary.relationalChecksPassed, recon1.summary.relationalChecksTotal);

      // -----------------------------------------------------------------------
      // TESTE 4: Repetição Segura (Idempotência) — 2ª execução no mesmo banco
      // -----------------------------------------------------------------------
      const { report: run2 } = await runFirestoreToPostgresMigration(env1.db, {
        mode: "synthetic",
        backupDir: fullBackupDir,
        reportDir: reportDir2,
      });
      const recon2 = await reconcileMigration(env1.db, {
        backupDir: fullBackupDir,
        inconsistencyReportPath: run2.inconsistencyReportPath,
        outputReportPath: path.join(reportDir2, "reconciliation-report.json"),
      });
      assert.equal(recon2.passed, true, "Conciliação após reexecução idempotente deve permanecer 100% válida.");
      assert.deepEqual(
        recon2.tableRowCounts,
        recon1.tableRowCounts,
        "Contagens de TODAS as 88 tabelas devem ser idênticas após repetição segura da importação."
      );
      assert.deepEqual(
        recon2.financialMetrics.map((m) => m.targetCentavos),
        recon1.financialMetrics.map((m) => m.targetCentavos),
        "Somas financeiras em centavos devem permanecer idênticas após replay."
      );

      // -----------------------------------------------------------------------
      // TESTE 5: Importação Incremental (--since) com delta backup
      // -----------------------------------------------------------------------
      const deltaBackupDir = path.join(workDir, "backup-delta");
      const { sinceUtc } = await generateSyntheticIncrementalDeltaBackup(deltaBackupDir);
      const { report: deltaReport } = await runFirestoreToPostgresMigration(env1.db, {
        mode: "synthetic",
        backupDir: deltaBackupDir,
        reportDir: reportDirDelta,
        sinceUtc,
      });

      assert.equal(deltaReport.incrementalSinceUtc, sinceUtc);
      assert.ok(
        deltaReport.summary.totalDocumentsFilteredBySince > 40,
        "Importação incremental deve filtrar documentos antigos anteriores ao sinceUtc."
      );
      // Verificar que o pedido ord-001 foi atualizado para paid / 349.80 e o cliente novo entrou
      const updatedOrdRes = await env1.db.execute(
        sql`SELECT status, payment_status, paid_amount::text AS paid_amount, remaining_amount::text AS remaining_amount FROM "public"."orders" WHERE order_code = 'MD2026001'`
      );
      const updatedOrd = updatedOrdRes.rows[0] as {
        status: string;
        payment_status: string;
        paid_amount: string;
        remaining_amount: string;
      };
      assert.equal(updatedOrd.status, "pronto");
      assert.equal(updatedOrd.payment_status, "paid");
      assert.equal(updatedOrd.paid_amount, "349.80");
      assert.equal(updatedOrd.remaining_amount, "0.00");

      const newCustRes = await env1.db.execute(
        sql`SELECT name FROM "public"."customers" WHERE code = 'CLI-DELTA-004'`
      );
      assert.equal((newCustRes.rows[0] as { name: string })?.name, "Bruno Oliveira Delta");

      const reconDelta = await reconcileMigration(env1.db, {
        backupDir: deltaBackupDir,
        inconsistencyReportPath: run1.inconsistencyReportPath,
        outputReportPath: path.join(reportDirDelta, "reconciliation-report.json"),
      });
      assert.equal(reconDelta.passed, true, "Conciliação após importação incremental delta deve passar 100%.");

      // -----------------------------------------------------------------------
      // TESTE 6: Interrupção simulada no meio + Retomada (--resume)
      // -----------------------------------------------------------------------
      const envResume = await createIsolatedPgliteDb();
      try {
        const checkpointPath = path.join(reportDirResume, "migration-checkpoint.json");
        let crashed = false;
        try {
          await runFirestoreToPostgresMigration(envResume.db, {
            mode: "synthetic",
            backupDir: fullBackupDir,
            reportDir: reportDirResume,
            checkpointPath,
            simulateCrashAfterSource: "customers",
          });
        } catch (err) {
          assert.ok(err instanceof SimulatedMigrationCrashError);
          crashed = true;
        }
        assert.equal(crashed, true, "Deve interromper exatamente após a coleção customers.");

        const interruptedCp = JSON.parse(fs.readFileSync(checkpointPath, "utf8")) as {
          status: string;
          completedSources: string[];
        };
        assert.equal(interruptedCp.status, "interrupted");
        assert.ok(interruptedCp.completedSources.includes("customers"));
        assert.ok(!interruptedCp.completedSources.includes("orders"));

        // Retomar a partir do checkpoint sem reprocessar fontes já comitadas
        const { report: resumedReport, checkpoint: finalCp } = await runFirestoreToPostgresMigration(
          envResume.db,
          {
            mode: "synthetic",
            backupDir: fullBackupDir,
            reportDir: reportDirResume,
            checkpointPath,
            resume: true,
          }
        );

        assert.equal(resumedReport.resumedFromCheckpoint, true);
        assert.equal(finalCp.status, "completed");
        assert.equal(finalCp.completedSources.length, expectedTotalSources);
        const skippedCount = resumedReport.collections.filter((c) => c.skippedAlreadyCompleted > 0).length;
        assert.equal(skippedCount, interruptedCp.completedSources.length, "Fontes já comitadas devem ser puladas na retomada.");

        const reconResumed = await reconcileMigration(envResume.db, {
          backupDir: fullBackupDir,
          inconsistencyReportPath: run1.inconsistencyReportPath,
        });
        assert.equal(reconResumed.passed, true, "Conciliação após retomada (--resume) deve bater 100%.");
        assert.deepEqual(
          reconResumed.tableRowCounts,
          recon1.tableRowCounts,
          "Estado final após queda + retomada deve ser 100% idêntico à execução contínua."
        );
      } finally {
        await envResume.pglite.close();
      }

      // -----------------------------------------------------------------------
      // TESTE 7: Travas de segurança do modo Staging / Produção
      // -----------------------------------------------------------------------
      assert.throws(
        () =>
          assertSafeStagingConnection({
            mode: "staging",
            databaseUrl: "postgresql://user:pass@db.staging.supabase.co:5432/postgres",
            dryRun: false,
            confirmStaging: false,
          }),
        /confirm-staging/i,
        "Modo staging sem --confirm-staging deve ser bloqueado."
      );
      assert.throws(
        () =>
          assertSafeStagingConnection({
            mode: "production-dry-run",
            databaseUrl: "postgresql://user:pass@db.example.supabase.co:5432/postgres",
            dryRun: false,
            confirmStaging: true,
          }),
        /dry-run/i,
        "Modo production-dry-run sem --dry-run deve ser bloqueado."
      );
      const validStaging = assertSafeStagingConnection({
        mode: "staging",
        databaseUrl: "postgresql://user:pass@db.staging.supabase.co:5432/postgres",
        dryRun: false,
        confirmStaging: true,
      });
      assert.equal(validStaging.tlsValidated, true, "Conexão remota staging deve exigir validação TLS/SSL.");

      console.log(
        JSON.stringify(
          {
            suite: "Etapa 07A — Migração Firestore → PostgreSQL",
            passed: true,
            catalogSourcesCovered: FIRESTORE_MIGRATION_CATALOG.length,
            initialImport: run1.summary,
            inconsistenciesClassified: incFile.totalInconsistencies,
            reconciliationInitial: recon1.summary,
            financialParity: recon1.financialMetrics.map((m) => ({
              metric: m.metric,
              source: m.sourceFormattedBrl,
              target: m.targetFormattedBrl,
              matched: m.matched,
            })),
            idempotentReplayVerified: true,
            interruptionAndResumeVerified: true,
            incrementalDeltaVerified: true,
            stagingSafetyGuardsVerified: true,
          },
          null,
          2
        )
      );
    } finally {
      await env1.pglite.close();
    }
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

runSuite().catch((err) => {
  console.error("[test-migration-07a] FALHOU:", err);
  process.exit(1);
});
