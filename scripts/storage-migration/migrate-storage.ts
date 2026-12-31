import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { Pool } from "pg";
import * as schema from "../../apps/api/src/db/schema.js";
import { runFirestoreToPostgresMigration } from "../migration/importer.js";
import { generateSyntheticBackup } from "../migration/synthetic-dataset.js";
import {
  LocalFilesystemSupabaseAdapter,
  RemoteSupabaseStorageAdapter,
} from "./adapters.js";
import { applySyntheticStorageOverlay } from "./binary-fixtures.js";
import { runStorageMigration } from "./migrator.js";
import { updatePostgresStorageReferences } from "./reference-updater.js";
import type { StorageMigrationMode } from "./types.js";

interface CliArgs {
  mode: StorageMigrationMode;
  backupDir: string;
  reportDir: string;
  localBucketDir: string;
  resume: boolean;
  dryRun: boolean;
  confirmStaging: boolean;
  skipDbUpdate: boolean;
  sinceUtc: string | null;
}

function parseCliArgs(argv: string[]): CliArgs {
  let mode: StorageMigrationMode = "synthetic";
  let backupDir = "";
  let reportDir = "";
  let localBucketDir = "";
  let resume = false;
  let dryRun = false;
  let confirmStaging = false;
  let skipDbUpdate = false;
  let sinceUtc: string | null = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--mode" && argv[i + 1]) {
      const m = argv[++i];
      if (m === "synthetic" || m === "staging" || m === "production-dry-run") {
        mode = m;
      } else {
        throw new Error(`Modo inválido: ${m}. Use synthetic | staging | production-dry-run.`);
      }
    } else if (arg === "--backup" && argv[i + 1]) {
      backupDir = argv[++i];
    } else if (arg === "--report-dir" && argv[i + 1]) {
      reportDir = argv[++i];
    } else if (arg === "--local-bucket-dir" && argv[i + 1]) {
      localBucketDir = argv[++i];
    } else if (arg === "--since" && argv[i + 1]) {
      sinceUtc = argv[++i];
    } else if (arg === "--resume") {
      resume = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--confirm-staging") {
      confirmStaging = true;
    } else if (arg === "--skip-db-update") {
      skipDbUpdate = true;
    }
  }

  return {
    mode,
    backupDir,
    reportDir,
    localBucketDir,
    resume,
    dryRun,
    confirmStaging,
    skipDbUpdate,
    sinceUtc,
  };
}

function applyAllMigrationsSql(client: PGlite): Promise<void> {
  const drizzleDir = path.resolve("drizzle");
  const files = fs
    .readdirSync(drizzleDir)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort();
  return (async () => {
    for (const f of files) {
      const sqlText = fs.readFileSync(path.join(drizzleDir, f), "utf8");
      await client.exec(sqlText);
    }
  })();
}

async function runCli(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));

  if (args.mode === "production-dry-run" && !args.dryRun) {
    throw new Error(
      "Bloqueio de segurança: --mode production-dry-run exige obrigatoriamente --dry-run (nunca executa escrita em produção)."
    );
  }

  if (args.mode === "synthetic") {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lapallyra-07b-synthetic-"));
    const backupDir = args.backupDir || path.join(tmpRoot, "backup");
    const reportDir = args.reportDir || path.join(tmpRoot, "reports");
    const bucketDir = args.localBucketDir || path.join(tmpRoot, "supabase-buckets");

    const pglite = new PGlite();
    await applyAllMigrationsSql(pglite);
    const db = drizzlePglite(pglite, { schema });

    try {
      // 1. Prepara backup sintético Etapa 07A + banco PostgreSQL experimental (88 tabelas)
      await generateSyntheticBackup(backupDir);
      await runFirestoreToPostgresMigration(db, {
        mode: "synthetic",
        backupDir,
        reportDir: path.join(tmpRoot, "reports-07a"),
      });

      // 2. Sobrepõe os binários reais (PNG RGBA/tRNS, WebP, JPEG, PDF, marcas legadas e arquivos corrompidos)
      await applySyntheticStorageOverlay({ backupDir, db });

      // 3. Executa migração integral Etapa 07B
      const adapter = new LocalFilesystemSupabaseAdapter({ rootDir: bucketDir });
      const manifest = await runStorageMigration(
        {
          mode: "synthetic",
          backupDir,
          reportDir,
          adapter,
          db: args.skipDbUpdate ? null : db,
          resume: args.resume,
          dryRun: args.dryRun,
          sinceUtc: args.sinceUtc,
          updateDatabaseReferences: !args.skipDbUpdate,
          verifyPostUploadBytes: true,
        },
        updatePostgresStorageReferences
      );

      console.log(
        JSON.stringify(
          {
            status: "ok",
            mode: manifest.mode,
            runId: manifest.runId,
            summary: manifest.summary,
            buckets: manifest.buckets,
            referenceUpdate: manifest.referenceUpdate
              ? {
                  totalTablesScanned: manifest.referenceUpdate.totalTablesScanned,
                  totalRowsUpdated: manifest.referenceUpdate.totalRowsUpdated,
                  totalReferencesUpdated: manifest.referenceUpdate.totalReferencesUpdated,
                  totalPrivateReferencesProtected:
                    manifest.referenceUpdate.totalPrivateReferencesProtected,
                  legacyMappingsUpserted: manifest.referenceUpdate.legacyMappingsUpserted,
                }
              : null,
            manifestPath: manifest.manifestPath,
            divergenceReportPath: manifest.divergenceReportPath,
          },
          null,
          2
        )
      );
    } finally {
      await pglite.close();
      if (!args.reportDir && !args.localBucketDir) {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    }
    return;
  }

  // Modo staging ou production-dry-run
  if (!args.backupDir) {
    throw new Error("Informe --backup <diretorio_do_backup_validado> para executar em staging.");
  }

  const reportDir =
    args.reportDir ||
    path.resolve("tmp/storage-migration-reports", `run-${Date.now()}`);

  const supabaseUrl =
    process.env.STAGING_SUPABASE_URL || process.env.SUPABASE_URL || "";
  const serviceRoleKey =
    process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "";

  const adapter = new RemoteSupabaseStorageAdapter({
    supabaseUrl,
    serviceRoleKey,
    confirmStaging: args.confirmStaging,
    dryRun: args.dryRun,
  });

  const stagingDbUrl =
    process.env.STAGING_DATABASE_URL || process.env.DATABASE_URL || "";
  let pool: Pool | null = null;
  let db = null;

  if (!args.skipDbUpdate && stagingDbUrl) {
    pool = new Pool({
      connectionString: stagingDbUrl,
      ssl: { rejectUnauthorized: true },
    });
    db = drizzlePg(pool, { schema });
  }

  try {
    const manifest = await runStorageMigration(
      {
        mode: args.mode,
        backupDir: args.backupDir,
        reportDir,
        adapter,
        db,
        resume: args.resume,
        dryRun: args.dryRun,
        sinceUtc: args.sinceUtc,
        updateDatabaseReferences: !args.skipDbUpdate && Boolean(db),
        verifyPostUploadBytes: !args.dryRun,
      },
      updatePostgresStorageReferences
    );

    console.log(
      JSON.stringify(
        {
          status: "ok",
          mode: manifest.mode,
          dryRun: manifest.dryRun,
          summary: manifest.summary,
          buckets: manifest.buckets,
          referenceUpdate: manifest.referenceUpdate,
          manifestPath: manifest.manifestPath,
          divergenceReportPath: manifest.divergenceReportPath,
        },
        null,
        2
      )
    );
  } finally {
    if (pool) {
      await pool.end();
    }
  }
}

runCli().catch((err) => {
  console.error("[ETAPA 07B | ERRO]", err instanceof Error ? err.message : err);
  process.exit(1);
});
