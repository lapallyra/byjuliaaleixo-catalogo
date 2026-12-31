import "dotenv/config";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzleNodePg } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { Pool } from "pg";
import * as schema from "../../apps/api/src/db/schema.js";
import { resolvePostgresSslConfig } from "../../apps/api/src/config/securityConfig.js";
import { runFirestoreToPostgresMigration } from "./importer.js";
import { reconcileMigration } from "./reconciler.js";
import { generateSyntheticBackup } from "./synthetic-dataset.js";
import type { MigrationTargetMode } from "./types.js";

interface CliArgs {
  mode: MigrationTargetMode;
  backupDir: string | null;
  reportDir: string | null;
  checkpointPath: string | null;
  sinceUtc: string | null;
  resume: boolean;
  dryRun: boolean;
  confirmStaging: boolean;
}

function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    mode: "synthetic",
    backupDir: null,
    reportDir: null,
    checkpointPath: null,
    sinceUtc: null,
    resume: false,
    dryRun: false,
    confirmStaging: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--mode" && argv[i + 1]) {
      const m = argv[++i];
      if (m !== "synthetic" && m !== "staging" && m !== "production-dry-run") {
        throw new Error(`Modo inválido "${m}". Use: synthetic | staging | production-dry-run.`);
      }
      args.mode = m;
    } else if (token === "--backup" && argv[i + 1]) {
      args.backupDir = argv[++i];
    } else if (token === "--report-dir" && argv[i + 1]) {
      args.reportDir = argv[++i];
    } else if (token === "--checkpoint" && argv[i + 1]) {
      args.checkpointPath = argv[++i];
    } else if (token === "--since" && argv[i + 1]) {
      args.sinceUtc = argv[++i];
    } else if (token === "--resume") {
      args.resume = true;
    } else if (token === "--dry-run") {
      args.dryRun = true;
    } else if (token === "--confirm-staging") {
      args.confirmStaging = true;
    }
  }

  return args;
}

/**
 * Proteção obrigatória contra gravação acidental em banco de produção ou sem confirmação explícita.
 */
export function assertSafeStagingConnection(params: {
  mode: MigrationTargetMode;
  databaseUrl: string | undefined;
  dryRun: boolean;
  confirmStaging: boolean;
}): { connectionString: string; ssl: ReturnType<typeof resolvePostgresSslConfig>["ssl"]; tlsValidated: boolean } {
  if (params.mode === "production-dry-run" && !params.dryRun) {
    throw new Error(
      "Modo production-dry-run exige obrigatoriamente --dry-run. A migração definitiva de cutover não pode ser executada na Etapa 07A."
    );
  }

  if (params.mode === "staging" && !params.dryRun && !params.confirmStaging) {
    throw new Error(
      "Migração real em staging bloqueada por segurança: informe --confirm-staging após validar o backup real da Etapa 02 e apontar DATABASE_URL para o ambiente isolado de staging."
    );
  }

  if (!params.databaseUrl || !params.databaseUrl.trim()) {
    throw new Error(
      "DATABASE_URL ausente. Configure a URL PostgreSQL/Supabase do ambiente isolado de staging antes de executar --mode staging."
    );
  }

  const lowerUrl = params.databaseUrl.toLowerCase();
  if (
    !params.dryRun &&
    (lowerUrl.includes("prod-primary") ||
      lowerUrl.includes("production") ||
      process.env.ALLOW_MIGRATION_TARGET_PRODUCTION === "true")
  ) {
    throw new Error(
      "Alvo bloqueado: URL ou flag de ambiente indica banco de produção. Utilize exclusivamente o banco isolado de staging."
    );
  }

  const sslResolved = resolvePostgresSslConfig({ databaseUrl: params.databaseUrl });
  return {
    connectionString: sslResolved.connectionString || params.databaseUrl,
    ssl: sslResolved.ssl,
    tlsValidated: sslResolved.validatesCertificate,
  };
}

async function runSyntheticMode(args: CliArgs): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "lapallyra-07a-synthetic-"));
  const backupDir = args.backupDir ? path.resolve(args.backupDir) : path.join(workDir, "backup-synthetic");
  const reportDir = args.reportDir ? path.resolve(args.reportDir) : path.join(workDir, "reports");

  if (!args.backupDir) {
    await generateSyntheticBackup(backupDir);
  }

  const pglite = new PGlite();
  await pglite.exec("SET TIME ZONE 'America/Sao_Paulo';");
  const db = drizzlePglite(pglite, { schema });
  await migratePglite(db, { migrationsFolder: path.resolve("drizzle") });

  const { report } = await runFirestoreToPostgresMigration(db, {
    mode: "synthetic",
    backupDir,
    reportDir,
    checkpointPath: args.checkpointPath ?? undefined,
    sinceUtc: args.sinceUtc,
    resume: args.resume,
    dryRun: args.dryRun,
  });

  const reconciliation = args.dryRun
    ? null
    : await reconcileMigration(db, {
        backupDir,
        inconsistencyReportPath: report.inconsistencyReportPath,
        outputReportPath: path.join(reportDir, "reconciliation-report.json"),
      });

  await pglite.close();

  console.log(
    JSON.stringify(
      {
        mode: "synthetic",
        migrationVersion: report.migrationVersion,
        backupId: report.backupId,
        backupVerified: report.backupVerified,
        dryRun: report.dryRun,
        summary: report.summary,
        inconsistenciesCount: report.inconsistenciesCount,
        reconciliationPassed: reconciliation?.passed ?? null,
        reconciliationSummary: reconciliation?.summary ?? null,
        reportDir,
      },
      null,
      2
    )
  );

  if (reconciliation && !reconciliation.passed) {
    process.exitCode = 1;
  }
}

async function runStagingMode(args: CliArgs): Promise<void> {
  if (!args.backupDir) {
    throw new Error("Informe o diretório do backup validado da Etapa 02 via --backup <caminho>.");
  }

  const backupDir = path.resolve(args.backupDir);
  const reportDir = path.resolve(
    args.reportDir ?? path.join(os.tmpdir(), `lapallyra-07a-staging-${Date.now()}`)
  );

  const safeConn = assertSafeStagingConnection({
    mode: args.mode,
    databaseUrl: process.env.STAGING_DATABASE_URL || process.env.DATABASE_URL,
    dryRun: args.dryRun,
    confirmStaging: args.confirmStaging,
  });

  const pool = new Pool({
    connectionString: safeConn.connectionString,
    ssl: safeConn.ssl,
    max: 5,
    connectionTimeoutMillis: 15_000,
  });
  pool.on("connect", (client) => {
    void client.query("SET TIME ZONE 'America/Sao_Paulo'");
  });

  try {
    const db = drizzleNodePg(pool, { schema });
    const { report } = await runFirestoreToPostgresMigration(db, {
      mode: args.mode,
      backupDir,
      reportDir,
      checkpointPath: args.checkpointPath ?? undefined,
      sinceUtc: args.sinceUtc,
      resume: args.resume,
      dryRun: args.dryRun,
    });

    const reconciliation = args.dryRun
      ? null
      : await reconcileMigration(db, {
          backupDir,
          inconsistencyReportPath: report.inconsistencyReportPath,
          outputReportPath: path.join(reportDir, "reconciliation-report.json"),
        });

    console.log(
      JSON.stringify(
        {
          mode: args.mode,
          tlsCertificateValidated: safeConn.tlsValidated,
          backupId: report.backupId,
          backupVerified: report.backupVerified,
          dryRun: report.dryRun,
          resumedFromCheckpoint: report.resumedFromCheckpoint,
          incrementalSinceUtc: report.incrementalSinceUtc,
          summary: report.summary,
          inconsistenciesCount: report.inconsistenciesCount,
          reconciliationPassed: reconciliation?.passed ?? null,
          reconciliationSummary: reconciliation?.summary ?? null,
          reportDir,
        },
        null,
        2
      )
    );

    if (reconciliation && !reconciliation.passed) {
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.mode === "synthetic") {
    await runSyntheticMode(args);
  } else {
    await runStagingMode(args);
  }
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[Etapa 07A Migration CLI] Erro: ${message}`);
    process.exit(1);
  });
}
