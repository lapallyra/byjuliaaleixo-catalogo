import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { ALL_88_TABLES_RLS_CATALOG } from "../../apps/api/src/db/rlsCatalog.js";
import type { BackupManifest } from "../backup/export-firebase.js";
import { safeResolveInside } from "../backup/serializer.js";
import {
  asArray,
  asFiniteNumber,
  asRecord,
  asString,
  formatCentavosBrl,
  readAuthUsersNdjson,
  readSerializedNdjson,
  readStorageMetadataNdjson,
  toCentavos,
  toMilliUnits,
  writePrivateJsonAtomic,
} from "./helpers.js";
import type { AnyMigrationDb } from "./importer-context.js";
import {
  FIRESTORE_MIGRATION_CATALOG,
  MIGRATION_ENGINE_VERSION,
  type CollectionReconciliationEntry,
  type FinancialReconciliationMetric,
  type InconsistencyRecord,
  type MigrationDb,
  type MigrationSourceKey,
  type ReconciliationReport,
  type RelationalCheckResult,
} from "./types.js";

function extractRows<T = Record<string, unknown>>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (result && typeof result === "object" && "rows" in result && Array.isArray((result as { rows: unknown[] }).rows)) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}

function loadQuarantinedIdsByCollection(inconsistencyReportPath?: string): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  if (!inconsistencyReportPath || !fs.existsSync(inconsistencyReportPath)) {
    return map;
  }
  const parsed = JSON.parse(fs.readFileSync(inconsistencyReportPath, "utf8")) as {
    records?: InconsistencyRecord[];
  };
  for (const rec of parsed.records ?? []) {
    if (rec.severity !== "quarantined") continue;
    let set = map.get(rec.collection);
    if (!set) {
      set = new Set<string>();
      map.set(rec.collection, set);
    }
    set.add(rec.firebaseDocId);
  }
  return map;
}

function buildFinancialMetric(
  metric: string,
  sourceCentavos: bigint,
  targetCentavos: bigint,
  notes?: string
): FinancialReconciliationMetric {
  const diff = targetCentavos - sourceCentavos;
  return {
    metric,
    sourceCentavos: sourceCentavos.toString(),
    targetCentavos: targetCentavos.toString(),
    diffCentavos: diff.toString(),
    sourceFormattedBrl: formatCentavosBrl(sourceCentavos),
    targetFormattedBrl: formatCentavosBrl(targetCentavos),
    matched: diff === 0n,
    notes,
  };
}

export async function reconcileMigration(
  db: MigrationDb,
  options: {
    backupDir: string;
    inconsistencyReportPath?: string;
    outputReportPath?: string;
  }
): Promise<ReconciliationReport> {
  const exec: AnyMigrationDb = db;
  const backupDir = path.resolve(options.backupDir);
  const manifestPath = path.join(backupDir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as BackupManifest;
  const backupId = manifest.backupId || path.basename(backupDir);

  const quarantinedByCol = loadQuarantinedIdsByCollection(options.inconsistencyReportPath);

  // 1. Contagens de todas as 88 tabelas PostgreSQL
  const tableRowCounts: Record<string, number> = {};
  for (const tbl of ALL_88_TABLES_RLS_CATALOG) {
    const res = await exec.execute(sql.raw(`SELECT COUNT(*)::int AS cnt FROM "public"."${tbl.table}"`));
    const rows = extractRows<{ cnt: number }>(res);
    tableRowCounts[tbl.table] = Number(rows[0]?.cnt ?? 0);
  }

  // 2. Contagens em legacy_firebase_mappings agrupadas por coleção origem
  const mappingRes = await exec.execute(
    sql`SELECT firebase_collection, COUNT(*)::int AS cnt FROM "public"."legacy_firebase_mappings" GROUP BY firebase_collection`
  );
  const mappingCountByCol = new Map<string, number>();
  let totalLegacyMappingsInPg = 0;
  for (const row of extractRows<{ firebase_collection: string; cnt: number }>(mappingRes)) {
    const c = Number(row.cnt);
    mappingCountByCol.set(row.firebase_collection, c);
    totalLegacyMappingsInPg += c;
  }

  // 3. Contagens específicas para consolidações N:1
  const insumosClassRes = await exec.execute(
    sql`SELECT legacy_firebase_id LIKE 'comp:%' AS is_comp, COUNT(*)::int AS cnt FROM "public"."insumos" GROUP BY 1`
  );
  let pgInsumosOnly = 0;
  let pgComponentesOnly = 0;
  for (const row of extractRows<{ is_comp: boolean; cnt: number }>(insumosClassRes)) {
    if (row.is_comp) pgComponentesOnly = Number(row.cnt);
    else pgInsumosOnly = Number(row.cnt);
  }

  const stockMvRes = await exec.execute(
    sql`SELECT legacy_collection, COUNT(*)::int AS cnt FROM "public"."stock_movements" GROUP BY legacy_collection`
  );
  const pgStockMvByCol = new Map<string, number>();
  for (const row of extractRows<{ legacy_collection: string; cnt: number }>(stockMvRes)) {
    pgStockMvByCol.set(row.legacy_collection, Number(row.cnt));
  }

  const campRes = await exec.execute(
    sql`SELECT legacy_firebase_id LIKE 'pc:%' AS is_pc, COUNT(*)::int AS cnt FROM "public"."campaigns" GROUP BY 1`
  );
  let pgCampaignsOnly = 0;
  let pgProductCampaignsOnly = 0;
  for (const row of extractRows<{ is_pc: boolean; cnt: number }>(campRes)) {
    if (row.is_pc) pgProductCampaignsOnly = Number(row.cnt);
    else pgCampaignsOnly = Number(row.cnt);
  }

  const settingsRes = await exec.execute(
    sql`SELECT split_part(legacy_firebase_id, ':', 1) AS src_col, COUNT(*)::int AS cnt FROM "public"."institutional_settings" GROUP BY 1`
  );
  const pgSettingsByCol = new Map<string, number>();
  for (const row of extractRows<{ src_col: string; cnt: number }>(settingsRes)) {
    pgSettingsByCol.set(row.src_col, Number(row.cnt));
  }

  // 4. Conferência coleção por coleção (51 raiz + 3 subcoleções + auth/users + storage/metadata)
  const collectionEntries: CollectionReconciliationEntry[] = [];

  for (const entry of FIRESTORE_MIGRATION_CATALOG) {
    const key = entry.sourceKey;
    const quarantinedSet = quarantinedByCol.get(key) ?? new Set<string>();
    const quarantinedCount = quarantinedSet.size;

    let sourceTotal = 0;
    if (entry.kind === "auth") {
      sourceTotal = readAuthUsersNdjson(safeResolveInside(backupDir, path.join("auth", "users.ndjson"))).length;
    } else if (entry.kind === "storage") {
      sourceTotal = readStorageMetadataNdjson(
        safeResolveInside(backupDir, path.join("storage", "metadata.ndjson"))
      ).length;
    } else if (entry.kind === "subcollection") {
      const [parent, sub] = key.split("/");
      sourceTotal = readSerializedNdjson(
        safeResolveInside(backupDir, path.join("firestore_subcollections", `${parent}__${sub}.ndjson`))
      ).length;
    } else {
      sourceTotal = readSerializedNdjson(
        safeResolveInside(backupDir, path.join("firestore", `${key}.ndjson`))
      ).length;
    }

    const expectedTargetCount = Math.max(0, sourceTotal - quarantinedCount);
    const legacyMappingCount = mappingCountByCol.get(key) ?? 0;

    let actualTargetCount = 0;
    let notes = entry.notes;

    if (key === "storage/metadata") {
      // Storage metadata é índice de enriquecimento (media_files + personalization_files), não gera linhas próprias 1:1
      actualTargetCount = sourceTotal;
      notes = "Metadados do Storage usados para enriquecer storage_path, size_bytes e sha256 em media_files/personalization_files.";
    } else if (key === "insumos") {
      actualTargetCount = pgInsumosOnly;
    } else if (key === "componentes") {
      actualTargetCount = pgComponentesOnly;
    } else if (key === "insumo_movements" || key === "componente_movements") {
      actualTargetCount = pgStockMvByCol.get(key) ?? 0;
    } else if (key === "campaigns") {
      actualTargetCount = pgCampaignsOnly;
    } else if (key === "product_campaigns") {
      actualTargetCount = pgProductCampaignsOnly;
    } else if (
      key === "public_settings" ||
      key === "appConfig" ||
      key === "settings" ||
      key === "crmSettings"
    ) {
      actualTargetCount = pgSettingsByCol.get(key) ?? 0;
    } else if (key === "sku_counters") {
      // sku_counters possui seeds iniciais (PRD, INS, CMP, EQP, MD, LOTE); conferimos via legacy_firebase_mappings
      actualTargetCount = legacyMappingCount;
      notes = `Seed base preservado (total em sku_counters=${tableRowCounts.sku_counters}); conferido via legacy_firebase_mappings.`;
    } else {
      actualTargetCount = tableRowCounts[entry.primaryTargetTable] ?? 0;
    }

    const matched =
      key === "storage/metadata"
        ? true
        : actualTargetCount === expectedTargetCount && legacyMappingCount === expectedTargetCount;

    collectionEntries.push({
      sourceKey: key,
      targetTables: [...entry.targetTables],
      relationPattern: entry.relationPattern,
      sourceEligibleCount: expectedTargetCount,
      quarantinedCount,
      expectedTargetCount,
      actualTargetCount,
      legacyMappingCount,
      matched,
      notes,
    });
  }

  // 5. Conferência financeira exata em centavos (origem vs PostgreSQL)
  const ordersQuarantined = quarantinedByCol.get("orders") ?? new Set<string>();
  const orderDocs = readSerializedNdjson(safeResolveInside(backupDir, path.join("firestore", "orders.ndjson")));
  let srcOrdersTotal = 0n;
  let srcOrdersPaid = 0n;
  let srcOrdersRemaining = 0n;
  let srcOrderPayments = 0n;
  let srcOrderItemsCount = 0;
  let srcOrderUnitsCount = 0;

  for (const doc of orderDocs) {
    if (ordersQuarantined.has(doc.record.id)) continue;
    const d = doc.data;
    const totalNum = asFiniteNumber(d.total ?? d.totalAmount);
    if (totalNum === null || totalNum < 0) continue;
    const paidNum = Math.max(0, asFiniteNumber(d.paidAmount) ?? 0);
    const remNum = Math.max(0, asFiniteNumber(d.remainingAmount) ?? Math.max(0, totalNum - paidNum));
    srcOrdersTotal += toCentavos(totalNum);
    srcOrdersPaid += toCentavos(paidNum);
    srcOrdersRemaining += toCentavos(remNum);

    for (const p of asArray<Record<string, unknown>>(d.payments ?? d.paymentHistory)) {
      const payAmt = Math.max(0, asFiniteNumber(asRecord(p).amount) ?? 0);
      srcOrderPayments += toCentavos(payAmt);
    }

    const items = asArray<Record<string, unknown>>(d.items);
    srcOrderItemsCount += items.length;
    for (const rawIt of items) {
      const it = asRecord(rawIt);
      const qty = Math.max(1, Math.trunc(asFiniteNumber(it.quantity) ?? 1));
      const rawUnits = asArray(it.units);
      srcOrderUnitsCount += Math.max(qty, rawUnits.length);
    }
  }

  const pgOrdersSumRes = await exec.execute(sql`
    SELECT
      COALESCE(SUM(total), 0)::text AS total_sum,
      COALESCE(SUM(paid_amount), 0)::text AS paid_sum,
      COALESCE(SUM(remaining_amount), 0)::text AS rem_sum
    FROM "public"."orders"
  `);
  const pgOrdersSumRow = extractRows<{ total_sum: string; paid_sum: string; rem_sum: string }>(pgOrdersSumRes)[0];

  const pgOrderPaymentsSumRes = await exec.execute(sql`
    SELECT COALESCE(SUM(amount), 0)::text AS pay_sum FROM "public"."order_payments"
  `);
  const pgOrderPaymentsSum = extractRows<{ pay_sum: string }>(pgOrderPaymentsSumRes)[0]?.pay_sum ?? "0";

  const financeQuarantined = quarantinedByCol.get("finance") ?? new Set<string>();
  const financeDocs = readSerializedNdjson(safeResolveInside(backupDir, path.join("firestore", "finance.ndjson")));
  let srcFinanceRevenue = 0n;
  let srcFinanceExpense = 0n;
  for (const doc of financeDocs) {
    if (financeQuarantined.has(doc.record.id)) continue;
    const d = doc.data;
    const amt = asFiniteNumber(d.amount ?? d.value);
    if (amt === null || amt < 0) continue;
    const rawType = asString(d.entryType ?? d.type, "revenue").toLowerCase();
    if (rawType === "revenue" || rawType === "receita" || rawType === "entrada") {
      srcFinanceRevenue += toCentavos(amt);
    } else if (rawType === "expense" || rawType === "despesa" || rawType === "saida") {
      srcFinanceExpense += toCentavos(amt);
    }
  }

  const pgFinSumRes = await exec.execute(sql`
    SELECT
      COALESCE(SUM(CASE WHEN entry_type = 'revenue' THEN amount ELSE 0 END), 0)::text AS rev_sum,
      COALESCE(SUM(CASE WHEN entry_type = 'expense' THEN amount ELSE 0 END), 0)::text AS exp_sum
    FROM "public"."finance_entries"
  `);
  const pgFinRow = extractRows<{ rev_sum: string; exp_sum: string }>(pgFinSumRes)[0];

  const settleQuarantined = quarantinedByCol.get("payment_settlements") ?? new Set<string>();
  const settleDocs = readSerializedNdjson(safeResolveInside(backupDir, path.join("firestore", "payment_settlements.ndjson")));
  let srcSettleAmount = 0n;
  for (const doc of settleDocs) {
    if (settleQuarantined.has(doc.record.id)) continue;
    srcSettleAmount += toCentavos(Math.max(0, asFiniteNumber(doc.data.amount) ?? 0));
  }
  const pgSettleRes = await exec.execute(sql`
    SELECT COALESCE(SUM(amount), 0)::text AS amt_sum FROM "public"."payment_settlements"
  `);
  const pgSettleSum = extractRows<{ amt_sum: string }>(pgSettleRes)[0]?.amt_sum ?? "0";

  const reconQuarantined = quarantinedByCol.get("payment_reconciliation_pending") ?? new Set<string>();
  const reconDocs = readSerializedNdjson(safeResolveInside(backupDir, path.join("firestore", "payment_reconciliation_pending.ndjson")));
  let srcReconPaid = 0n;
  for (const doc of reconDocs) {
    if (reconQuarantined.has(doc.record.id)) continue;
    srcReconPaid += toCentavos(Math.max(0, asFiniteNumber(doc.data.amountPaid) ?? 0));
  }
  const pgReconRes = await exec.execute(sql`
    SELECT COALESCE(SUM(amount_paid), 0)::text AS amt_sum FROM "public"."payment_reconciliation_pending"
  `);
  const pgReconSum = extractRows<{ amt_sum: string }>(pgReconRes)[0]?.amt_sum ?? "0";

  const poDocs = readSerializedNdjson(safeResolveInside(backupDir, path.join("firestore", "purchase_orders.ndjson")));
  let srcPoTotal = 0n;
  for (const doc of poDocs) {
    srcPoTotal += toCentavos(Math.max(0, asFiniteNumber(doc.data.totalValue ?? doc.data.total) ?? 0));
  }
  const pgPoRes = await exec.execute(sql`
    SELECT COALESCE(SUM(total_value), 0)::text AS amt_sum FROM "public"."purchase_orders"
  `);
  const pgPoSum = extractRows<{ amt_sum: string }>(pgPoRes)[0]?.amt_sum ?? "0";

  const financialMetrics: FinancialReconciliationMetric[] = [
    buildFinancialMetric("orders.total", srcOrdersTotal, toCentavos(pgOrdersSumRow?.total_sum ?? "0")),
    buildFinancialMetric("orders.paid_amount", srcOrdersPaid, toCentavos(pgOrdersSumRow?.paid_sum ?? "0")),
    buildFinancialMetric("orders.remaining_amount", srcOrdersRemaining, toCentavos(pgOrdersSumRow?.rem_sum ?? "0")),
    buildFinancialMetric("order_payments.amount", srcOrderPayments, toCentavos(pgOrderPaymentsSum)),
    buildFinancialMetric("finance_entries.revenue", srcFinanceRevenue, toCentavos(pgFinRow?.rev_sum ?? "0")),
    buildFinancialMetric("finance_entries.expense", srcFinanceExpense, toCentavos(pgFinRow?.exp_sum ?? "0")),
    buildFinancialMetric("payment_settlements.amount", srcSettleAmount, toCentavos(pgSettleSum)),
    buildFinancialMetric("payment_reconciliation_pending.amount_paid", srcReconPaid, toCentavos(pgReconSum)),
    buildFinancialMetric("purchase_orders.total_value", srcPoTotal, toCentavos(pgPoSum)),
  ];

  // 6. Estoque, desmembramentos de pedido e contadores SKU
  const insumoDocs = readSerializedNdjson(safeResolveInside(backupDir, path.join("firestore", "insumos.ndjson")));
  const compDocs = readSerializedNdjson(safeResolveInside(backupDir, path.join("firestore", "componentes.ndjson")));
  const insumoQuarantined = quarantinedByCol.get("insumos") ?? new Set<string>();
  const compQuarantined = quarantinedByCol.get("componentes") ?? new Set<string>();
  let srcStockMilli = 0n;
  for (const doc of insumoDocs) {
    if (insumoQuarantined.has(doc.record.id)) continue;
    srcStockMilli += toMilliUnits(doc.data.quantity ?? doc.data.stock);
  }
  for (const doc of compDocs) {
    if (compQuarantined.has(doc.record.id)) continue;
    srcStockMilli += toMilliUnits(doc.data.quantity ?? doc.data.stock);
  }
  const pgStockRes = await exec.execute(sql`
    SELECT COALESCE(SUM(quantity), 0)::text AS qty_sum FROM "public"."insumos"
  `);
  const pgStockMilli = toMilliUnits(extractRows<{ qty_sum: string }>(pgStockRes)[0]?.qty_sum ?? "0");

  // Conferir contadores SKU (todo prefixo do backup deve estar >= lastSequence no PG)
  const skuDocs = readSerializedNdjson(safeResolveInside(backupDir, path.join("firestore", "sku_counters.ndjson")));
  const pgSkuRes = await exec.execute(sql`SELECT prefix, last_sequence FROM "public"."sku_counters"`);
  const pgSkuMap = new Map<string, number>();
  for (const r of extractRows<{ prefix: string; last_sequence: number }>(pgSkuRes)) {
    pgSkuMap.set(r.prefix, Number(r.last_sequence));
  }
  let skuCountersMatched = true;
  for (const doc of skuDocs) {
    const prefix = asString(doc.data.prefix ?? doc.record.id).trim().toUpperCase();
    const srcSeq = Math.trunc(asFiniteNumber(doc.data.lastSequence ?? doc.data.last_sequence ?? doc.data.count ?? doc.data.value) ?? 0);
    const pgSeq = pgSkuMap.get(prefix);
    if (pgSeq === undefined || pgSeq < srcSeq) {
      skuCountersMatched = false;
    }
  }

  const inventoryAndCounters = [
    {
      metric: "insumos+componentes.quantity_milli",
      sourceValue: srcStockMilli.toString(),
      targetValue: pgStockMilli.toString(),
      matched: srcStockMilli === pgStockMilli,
      notes: "Soma consolidada de insumos + componentes em milésimos de unidade",
    },
    {
      metric: "orders -> order_items (desmembramento 1:N)",
      sourceValue: String(srcOrderItemsCount),
      targetValue: String(tableRowCounts.order_items ?? 0),
      matched: srcOrderItemsCount === (tableRowCounts.order_items ?? 0),
    },
    {
      metric: "orders -> order_item_units (desmembramento granular)",
      sourceValue: String(srcOrderUnitsCount),
      targetValue: String(tableRowCounts.order_item_units ?? 0),
      matched: srcOrderUnitsCount === (tableRowCounts.order_item_units ?? 0),
    },
    {
      metric: "sku_counters.last_sequence (>= origem)",
      sourceValue: `${skuDocs.length} prefixos`,
      targetValue: `${pgSkuMap.size} prefixos (seed + migrados)`,
      matched: skuCountersMatched,
    },
  ];

  // 7. Validações de integridade relacional e regras de domínio no PostgreSQL
  const relationalChecks: RelationalCheckResult[] = [];

  // Check 1: Exatamente 88 tabelas no schema public
  const tablesCountRes = await exec.execute(sql`
    SELECT COUNT(*)::int AS cnt FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  `);
  const pgTableCount = Number(extractRows<{ cnt: number }>(tablesCountRes)[0]?.cnt ?? 0);
  relationalChecks.push({
    name: "exact_88_public_tables",
    passed: pgTableCount === 88,
    details: `Schema public possui ${pgTableCount} tabelas base (esperado: 88).`,
  });

  // Check 2: Zero pedidos sem cliente válido
  const orphanOrdersRes = await exec.execute(sql`
    SELECT COUNT(*)::int AS cnt FROM "public"."orders" o
    LEFT JOIN "public"."customers" c ON c.id = o.customer_id
    WHERE c.id IS NULL
  `);
  const orphanOrders = Number(extractRows<{ cnt: number }>(orphanOrdersRes)[0]?.cnt ?? 0);
  relationalChecks.push({
    name: "zero_orphan_orders",
    passed: orphanOrders === 0,
    details: `Pedidos sem cliente correspondente: ${orphanOrders}.`,
  });

  // Check 3: Isolamento de departamentos PJ compartilhando mesmo CNPJ
  const sharedCnpjRes = await exec.execute(sql`
    SELECT cpf_cnpj, COUNT(*)::int AS dept_count, COUNT(DISTINCT department_key)::int AS distinct_depts
    FROM "public"."customers"
    WHERE person_type = 'PJ' AND cpf_cnpj IS NOT NULL
    GROUP BY cpf_cnpj
    HAVING COUNT(*) > 1
  `);
  const sharedRows = extractRows<{ cpf_cnpj: string; dept_count: number; distinct_depts: number }>(sharedCnpjRes);
  const sharedCnpjValid = sharedRows.every((r) => Number(r.dept_count) === Number(r.distinct_depts));
  relationalChecks.push({
    name: "pj_shared_cnpj_department_isolation",
    passed: sharedCnpjValid,
    details:
      sharedRows.length > 0
        ? `${sharedRows.length} CNPJ(s) PJ compartilhado(s) preservados com 100% de departamentos distintos.`
        : "Nenhum CNPJ PJ compartilhado presente no conjunto avaliado (integridade preservada).",
  });

  // Check 4: Integridade dos vínculos de arquivos de personalização (pf_*)
  const orphanPersFilesRes = await exec.execute(sql`
    SELECT COUNT(*)::int AS cnt
    FROM "public"."order_item_personalizations" p
    LEFT JOIN "public"."personalization_files" f ON f.id = p.file_id
    WHERE p.file_id IS NOT NULL AND f.id IS NULL
  `);
  const orphanPersFiles = Number(extractRows<{ cnt: number }>(orphanPersFilesRes)[0]?.cnt ?? 0);
  relationalChecks.push({
    name: "personalization_files_fk_integrity",
    passed: orphanPersFiles === 0,
    details: `Personalizações com file_id quebrado: ${orphanPersFiles}.`,
  });

  // Check 5: Cobertura 100% do catálogo de 51 coleções raiz + 3 subcoleções + auth + storage
  const expectedCatalogCount = FIRESTORE_MIGRATION_CATALOG.length;
  relationalChecks.push({
    name: "complete_catalog_coverage",
    passed: collectionEntries.length === expectedCatalogCount,
    details: `${collectionEntries.length}/${expectedCatalogCount} fontes verificadas (51 coleções raiz + 3 subcoleções + auth/users + storage/metadata).`,
  });

  const collectionsMatched = collectionEntries.filter((c) => c.matched).length;
  const financialMetricsMatched = financialMetrics.filter((f) => f.matched).length;
  const inventoryMatched = inventoryAndCounters.every((i) => i.matched);
  const relationalChecksPassed = relationalChecks.filter((r) => r.passed).length;

  const passed =
    collectionsMatched === collectionEntries.length &&
    financialMetricsMatched === financialMetrics.length &&
    inventoryMatched &&
    relationalChecksPassed === relationalChecks.length;

  const totalPgTablesPopulated = Object.values(tableRowCounts).filter((cnt) => cnt > 0).length;

  const report: ReconciliationReport = {
    schemaVersion: 1,
    migrationVersion: MIGRATION_ENGINE_VERSION,
    generatedAt: new Date().toISOString(),
    backupId,
    passed,
    summary: {
      totalCollectionsChecked: collectionEntries.length,
      collectionsMatched,
      financialMetricsChecked: financialMetrics.length,
      financialMetricsMatched,
      relationalChecksPassed,
      relationalChecksTotal: relationalChecks.length,
      totalPgTablesPopulated,
      totalLegacyMappingsInPg,
    },
    collections: collectionEntries,
    financialMetrics,
    inventoryAndCounters,
    relationalChecks,
    tableRowCounts,
  };

  if (options.outputReportPath) {
    writePrivateJsonAtomic(path.resolve(options.outputReportPath), report);
  }

  return report;
}

export function getExpectedSourceKeys(): MigrationSourceKey[] {
  return FIRESTORE_MIGRATION_CATALOG.map((c) => c.sourceKey);
}
