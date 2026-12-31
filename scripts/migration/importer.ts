import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { verifyBackupDirectory } from "../backup/verify-backup.js";
import type { BackupManifest } from "../backup/export-firebase.js";
import { ensurePrivateDir, writePrivateJsonAtomic } from "./helpers.js";
import {
  MigrationRuntimeContext,
  type AnyMigrationDb,
  type SourceHandlerResult,
} from "./importer-context.js";
import {
  indexStorageMetadata,
  migrateAddons,
  migrateAdminUsers,
  migrateAuthUsers,
  migrateCampaignsCollection,
  migrateCommemorativeDates,
  migrateCoupons,
  migrateCustomers,
  migrateEquipments,
  migrateInsumoCategories,
  migrateInsumoSubcategories,
  migrateInsumosOrComponentes,
  migrateMediaFiles,
  migrateMediaFolders,
  migrateMemories,
  migratePendingOwnershipChallenges,
  migratePrizes,
  migrateProductCategories,
  migrateProductCollections,
  migrateProducts,
  migrateProductSubcategories,
  migrateProductTypes,
  migratePromotionalCampaigns,
  migrateSettingsCollection,
  migrateSkuCounters,
  migrateSuppliers,
} from "./importer-handlers-core.js";
import {
  migrateAuditLogs,
  migrateChecklist,
  migrateCheckoutFunnelLogs,
  migrateCustomerCompletionTokens,
  migrateFeedbacks,
  migrateFinanceEntries,
  migrateGiftLists,
  migrateMonthlyProfitHistory,
  migrateOperationalEvents,
  migrateOrders,
  migrateOrderVersions,
  migratePaymentReconciliationPending,
  migratePaymentSettlements,
  migratePendingDebtReviewAlerts,
  migratePersonalizationFiles,
  migrateProductionBatches,
  migratePurchaseOrders,
  migrateReviews,
  migrateStockMovements,
  migrateSuggestions,
  migrateSystemNotifications,
  migrateTelegramDedup,
  migrateTelegramLogs,
  migrateTrackableLinkDailyUniques,
  migrateTrackableLinkEvents,
  migrateTrackableLinks,
} from "./importer-handlers-ops.js";
import {
  FIRESTORE_MIGRATION_CATALOG,
  MIGRATION_ENGINE_VERSION,
  type CollectionMigrationStats,
  type MigrationCheckpoint,
  type MigrationDb,
  type MigrationOptions,
  type MigrationRunReport,
  type MigrationSourceKey,
} from "./types.js";

type SourceHandler = (
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
) => Promise<SourceHandlerResult>;

const SOURCE_HANDLERS: Record<MigrationSourceKey, SourceHandler> = {
  "auth/users": migrateAuthUsers,
  admin_users: migrateAdminUsers,
  sku_counters: migrateSkuCounters,
  public_settings: (tx, ctx) => migrateSettingsCollection(tx, ctx, "public_settings"),
  appConfig: (tx, ctx) => migrateSettingsCollection(tx, ctx, "appConfig"),
  settings: (tx, ctx) => migrateSettingsCollection(tx, ctx, "settings"),
  crmSettings: (tx, ctx) => migrateSettingsCollection(tx, ctx, "crmSettings"),
  "storage/metadata": indexStorageMetadata,
  media_folders: migrateMediaFolders,
  media_files: migrateMediaFiles,
  product_categories: migrateProductCategories,
  product_subcategories: migrateProductSubcategories,
  product_types: migrateProductTypes,
  insumo_categories: migrateInsumoCategories,
  insumo_subcategories: migrateInsumoSubcategories,
  suppliers: migrateSuppliers,
  equipamentos: migrateEquipments,
  insumos: (tx, ctx) => migrateInsumosOrComponentes(tx, ctx, "insumos"),
  componentes: (tx, ctx) => migrateInsumosOrComponentes(tx, ctx, "componentes"),
  addons: migrateAddons,
  products: migrateProducts,
  product_collections: migrateProductCollections,
  campaigns: (tx, ctx) => migrateCampaignsCollection(tx, ctx, "campaigns"),
  product_campaigns: (tx, ctx) => migrateCampaignsCollection(tx, ctx, "product_campaigns"),
  promotional_campaigns: migratePromotionalCampaigns,
  datas_comemorativas: migrateCommemorativeDates,
  coupons: migrateCoupons,
  prizes: migratePrizes,
  customers: migrateCustomers,
  memories: migrateMemories,
  pending_ownership_challenges: migratePendingOwnershipChallenges,
  personalization_files: migratePersonalizationFiles,
  orders: migrateOrders,
  "orders/versions": migrateOrderVersions,
  customer_completion_tokens: migrateCustomerCompletionTokens,
  productionBatches: migrateProductionBatches,
  checklist: migrateChecklist,
  purchase_orders: migratePurchaseOrders,
  insumo_movements: (tx, ctx) => migrateStockMovements(tx, ctx, "insumo_movements"),
  componente_movements: (tx, ctx) => migrateStockMovements(tx, ctx, "componente_movements"),
  finance: migrateFinanceEntries,
  monthly_profit_history: migrateMonthlyProfitHistory,
  payment_settlements: migratePaymentSettlements,
  payment_reconciliation_pending: migratePaymentReconciliationPending,
  pending_debt_review_alerts: migratePendingDebtReviewAlerts,
  giftLists: migrateGiftLists,
  reviews: migrateReviews,
  feedbacks: migrateFeedbacks,
  suggestions: migrateSuggestions,
  checkout_funnel_logs: migrateCheckoutFunnelLogs,
  trackable_links: migrateTrackableLinks,
  "trackable_links/events": migrateTrackableLinkEvents,
  "trackable_links/daily_uniques": migrateTrackableLinkDailyUniques,
  system_notifications: migrateSystemNotifications,
  telegram_dedup: migrateTelegramDedup,
  telegram_logs: migrateTelegramLogs,
  events: migrateOperationalEvents,
  audit_logs: migrateAuditLogs,
};

export class SimulatedMigrationCrashError extends Error {
  public readonly crashedAfterSource: MigrationSourceKey;

  constructor(sourceKey: MigrationSourceKey) {
    super(`Queda simulada após commit da fonte "${sourceKey}" para teste de retomada.`);
    this.name = "SimulatedMigrationCrashError";
    this.crashedAfterSource = sourceKey;
  }
}

export async function runFirestoreToPostgresMigration(
  db: MigrationDb,
  options: MigrationOptions
): Promise<{
  report: MigrationRunReport;
  checkpoint: MigrationCheckpoint;
}> {
  const backupDir = path.resolve(options.backupDir);
  const reportDir = path.resolve(options.reportDir);
  ensurePrivateDir(reportDir);

  const checkpointPath = path.resolve(
    options.checkpointPath ?? path.join(reportDir, "migration-checkpoint.json")
  );
  const inconsistencyReportPath = path.join(reportDir, "inconsistency-report.json");
  const migrationReportPath = path.join(reportDir, "migration-report.json");

  // 1. Pré-validação obrigatória de integridade dos arquivos e checksums do backup da Etapa 02
  const verification = await verifyBackupDirectory(backupDir);
  const fileIntegrityOk =
    verification.stats.missingArtifacts === 0 &&
    verification.stats.corruptedArtifacts === 0 &&
    verification.stats.duplicatePaths === 0 &&
    verification.stats.invalidJsonLines === 0 &&
    verification.stats.missingStorageObjects === 0;
  if (!fileIntegrityOk && !options.allowInvalidChecksumForTest) {
    throw new Error(
      `Backup com integridade de arquivos violada em "${backupDir}". Erros: ${verification.errors.join("; ")}`
    );
  }

  const manifestPath = path.join(backupDir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as BackupManifest;
  const backupId = manifest.backupId || path.basename(backupDir);

  // 2. Carregar ou inicializar checkpoint versionado e retomável
  let checkpoint: MigrationCheckpoint;
  let resumedFromCheckpoint = false;

  if (options.resume && fs.existsSync(checkpointPath)) {
    const existing = JSON.parse(fs.readFileSync(checkpointPath, "utf8")) as MigrationCheckpoint;
    if (existing.backupId !== backupId) {
      throw new Error(
        `Checkpoint incompatível: checkpoint pertence ao backup "${existing.backupId}", mas o backup informado é "${backupId}".`
      );
    }
    checkpoint = {
      ...existing,
      status: "running",
      updatedAt: new Date().toISOString(),
    };
    resumedFromCheckpoint = true;
  } else {
    checkpoint = {
      schemaVersion: 1,
      migrationVersion: MIGRATION_ENGINE_VERSION,
      runId: `mig-${crypto.randomBytes(6).toString("hex")}`,
      backupId,
      mode: options.mode,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      sinceUtc: options.sinceUtc ?? null,
      completedSources: [],
      inProgressSource: null,
      lastProcessedDocId: null,
      totalImported: 0,
      totalQuarantined: 0,
      totalWarnings: 0,
      status: "running",
    };
  }

  const startedAt = new Date().toISOString();
  const ctx = new MigrationRuntimeContext({
    backupDir,
    sinceUtc: options.sinceUtc ?? null,
    dryRun: Boolean(options.dryRun),
  });

  // Pré-carregar mapeamentos legados já persistidos no PostgreSQL (fundamental para --resume e incremental)
  await ctx.preloadFromDatabase(db);

  // Sempre recarregar índice de metadados do Storage em memória (não escreve tabela; apenas enriquece media/personalization)
  const completedSet = new Set<MigrationSourceKey>(checkpoint.completedSources);
  if (completedSet.has("storage/metadata")) {
    await indexStorageMetadata(db as AnyMigrationDb, ctx);
  }

  const collectionStats: CollectionMigrationStats[] = [];

  // 3. Executar cada fonte em ordem topológica dentro de transação PostgreSQL atômica
  for (const entry of FIRESTORE_MIGRATION_CATALOG) {
    const sourceKey = entry.sourceKey;
    const t0 = Date.now();

    if (resumedFromCheckpoint && completedSet.has(sourceKey)) {
      collectionStats.push({
        sourceKey,
        targetTables: [...entry.targetTables],
        relationPattern: entry.relationPattern,
        sourceRead: 0,
        filteredOutBySince: 0,
        imported: 0,
        skippedAlreadyCompleted: 1,
        quarantined: 0,
        warnings: 0,
        childRowsWritten: {},
        durationMs: Date.now() - t0,
      });
      continue;
    }

    checkpoint.inProgressSource = sourceKey;
    checkpoint.updatedAt = new Date().toISOString();
    writePrivateJsonAtomic(checkpointPath, checkpoint);

    const handler = SOURCE_HANDLERS[sourceKey];
    let handlerResult: SourceHandlerResult;

    const execDb: AnyMigrationDb = db;
    if (options.dryRun || sourceKey === "storage/metadata") {
      handlerResult = await handler(execDb, ctx);
    } else {
      handlerResult = await execDb.transaction(async (tx: AnyMigrationDb) => {
        await tx.execute(sql`SET LOCAL TIME ZONE 'America/Sao_Paulo'`);
        await tx.execute(sql`SET LOCAL app.backend_service = 'true'`);
        return handler(tx, ctx);
      });
    }

    collectionStats.push({
      sourceKey,
      targetTables: [...entry.targetTables],
      relationPattern: entry.relationPattern,
      sourceRead: handlerResult.sourceRead,
      filteredOutBySince: handlerResult.filteredOutBySince,
      imported: handlerResult.imported,
      skippedAlreadyCompleted: 0,
      quarantined: handlerResult.quarantined,
      warnings: handlerResult.warnings,
      childRowsWritten: handlerResult.childRowsWritten,
      durationMs: Date.now() - t0,
    });

    // Registrar commit bem-sucedido no checkpoint atômico
    if (!completedSet.has(sourceKey)) {
      checkpoint.completedSources.push(sourceKey);
      completedSet.add(sourceKey);
    }
    checkpoint.inProgressSource = null;
    checkpoint.lastProcessedDocId = handlerResult.lastProcessedDocId;
    checkpoint.totalImported += handlerResult.imported;
    checkpoint.totalQuarantined += handlerResult.quarantined;
    checkpoint.totalWarnings += handlerResult.warnings;
    checkpoint.updatedAt = new Date().toISOString();
    writePrivateJsonAtomic(checkpointPath, checkpoint);

    // Gancho determinístico para teste de interrupção + retomada
    if (options.simulateCrashAfterSource && options.simulateCrashAfterSource === sourceKey) {
      checkpoint.status = "interrupted";
      checkpoint.updatedAt = new Date().toISOString();
      writePrivateJsonAtomic(checkpointPath, checkpoint);
      throw new SimulatedMigrationCrashError(sourceKey);
    }
  }

  checkpoint.status = "completed";
  checkpoint.updatedAt = new Date().toISOString();
  writePrivateJsonAtomic(checkpointPath, checkpoint);

  const finishedAt = new Date().toISOString();

  // Persistir relatório detalhado de inconsistências (com documentos originais preservados)
  writePrivateJsonAtomic(inconsistencyReportPath, {
    schemaVersion: 1,
    migrationVersion: MIGRATION_ENGINE_VERSION,
    runId: checkpoint.runId,
    backupId,
    generatedAt: finishedAt,
    totalInconsistencies: ctx.inconsistencies.length,
    bySeverity: {
      quarantined: ctx.inconsistencies.filter((i) => i.severity === "quarantined").length,
      warning: ctx.inconsistencies.filter((i) => i.severity === "warning").length,
      error: ctx.inconsistencies.filter((i) => i.severity === "error").length,
    },
    records: ctx.inconsistencies,
  });

  const report: MigrationRunReport = {
    schemaVersion: 1,
    migrationVersion: MIGRATION_ENGINE_VERSION,
    runId: checkpoint.runId,
    mode: options.mode,
    backupId,
    backupDir,
    backupVerified: fileIntegrityOk,
    startedAt,
    finishedAt,
    resumedFromCheckpoint,
    incrementalSinceUtc: options.sinceUtc ?? null,
    dryRun: Boolean(options.dryRun),
    summary: {
      totalSourcesPlanned: FIRESTORE_MIGRATION_CATALOG.length,
      totalSourcesCompleted: checkpoint.completedSources.length,
      totalSourceDocumentsRead: collectionStats.reduce((acc, c) => acc + c.sourceRead, 0),
      totalDocumentsImported: collectionStats.reduce((acc, c) => acc + c.imported, 0),
      totalDocumentsFilteredBySince: collectionStats.reduce((acc, c) => acc + c.filteredOutBySince, 0),
      totalDocumentsQuarantined: collectionStats.reduce((acc, c) => acc + c.quarantined, 0),
      totalWarnings: collectionStats.reduce((acc, c) => acc + c.warnings, 0),
      totalLegacyMappingsUpserted: ctx.totalLegacyMappingsUpserted,
      storageMetadataReferenced: ctx.storageMetadataReferenced,
    },
    collections: collectionStats,
    inconsistenciesCount: ctx.inconsistencies.length,
    inconsistencyReportPath,
    checkpointPath,
  };

  writePrivateJsonAtomic(migrationReportPath, report);

  return { report, checkpoint };
}
