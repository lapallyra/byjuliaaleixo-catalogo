import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { BackupManifest } from "./export-firebase.js";
import {
  extractComparableTimestampMs,
  safeResolveInside,
  sha256File,
  type SerializedDocRecord,
} from "./serializer.js";

export interface StorageMetaRow {
  name: string;
  localRelativePath: string;
  sizeBytes?: number;
  contentType?: string | null;
  updated?: string | null;
  sha256?: string;
}

export interface ReconciliationReport {
  reconciledAtUtc: string;
  baselineBackupId: string;
  baselineReferenceUtc: string;
  deltaBackupId: string | null;
  deltaReferenceUtc: string | null;
  passed: boolean;
  stats: {
    baselineDocsTotal: number;
    comparisonDocsTotal: number;
    addedDocs: number;
    updatedDocs: number;
    deletedDocs: number;
    unchangedDocs: number;
    missingTimestampDocs: number;
    movedOrRelinkedDocs: number;
    postCutoffNewOrdersOrPayments: number;
    storageBaselineCount: number;
    storageComparisonCount: number;
    storageAdded: number;
    storageModified: number;
    storageDeleted: number;
    storageUnchanged: number;
    authUsersBaseline: number;
    authUsersComparison: number;
  };
  deletedDocPaths: string[];
  movedOrRelinkedDetails: Array<{ path: string; field: string }>;
  postCutoffNewPaths: string[];
  storageModifiedNames: string[];
  storageDeletedNames: string[];
  warnings: string[];
  errors: string[];
}

interface LoadedSnapshot {
  manifest: BackupManifest;
  docs: Map<string, SerializedDocRecord>;
  storage: Map<string, StorageMetaRow>;
  authUids: Set<string>;
}

function readNdjson<T>(filePath: string): T[] {
  if (!fs.existsSync(filePath)) return [];
  const lines = fs
    .readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  return lines.map((l) => JSON.parse(l) as T);
}

function loadBackupSnapshot(backupDir: string): LoadedSnapshot {
  const absDir = path.resolve(backupDir);
  const manifestPath = safeResolveInside(absDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Manifesto não encontrado em: ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as BackupManifest;
  const docs = new Map<string, SerializedDocRecord>();
  const storage = new Map<string, StorageMetaRow>();
  const authUids = new Set<string>();

  for (const art of manifest.artifacts || []) {
    const absArt = safeResolveInside(absDir, art.relativePath);
    if (!fs.existsSync(absArt)) continue;

    if (art.kind === "firestore" || art.kind === "firestore_subcollection") {
      for (const row of readNdjson<SerializedDocRecord>(absArt)) {
        if (row.path) docs.set(row.path, row);
      }
    } else if (art.kind === "storage_metadata") {
      for (const row of readNdjson<StorageMetaRow>(absArt)) {
        if (row.name) storage.set(row.name, row);
      }
    } else if (art.kind === "auth") {
      for (const row of readNdjson<{ uid?: string }>(absArt)) {
        if (row.uid) authUids.add(row.uid);
      }
    }
  }

  return { manifest, docs, storage, authUids };
}

function hasAnyTimestamp(rec: SerializedDocRecord): boolean {
  return (
    extractComparableTimestampMs(rec.updateTime) !== null ||
    extractComparableTimestampMs(rec.createTime) !== null ||
    extractComparableTimestampMs(rec.data.updatedAt) !== null ||
    extractComparableTimestampMs(rec.data.createdAt) !== null ||
    extractComparableTimestampMs(rec.data.date) !== null
  );
}

function getDocLatestMs(rec: SerializedDocRecord): number | null {
  const vals = [
    extractComparableTimestampMs(rec.updateTime),
    extractComparableTimestampMs(rec.data.updatedAt),
    extractComparableTimestampMs(rec.createTime),
    extractComparableTimestampMs(rec.data.createdAt),
    extractComparableTimestampMs(rec.data.date),
  ].filter((n): n is number => n !== null);
  return vals.length > 0 ? Math.max(...vals) : null;
}

function stableJson(val: unknown): string {
  if (val === null || typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(stableJson).join(",")}]`;
  const entries = Object.entries(val as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
}

export async function reconcileBackups(
  baselineDir: string,
  comparisonDir: string,
  options?: {
    isIncrementalDeltaOnly?: boolean;
    cutoffUtc?: string | null;
    outputReportPath?: string;
  }
): Promise<ReconciliationReport> {
  const base = loadBackupSnapshot(baselineDir);
  const comp = loadBackupSnapshot(comparisonDir);
  const cutoffMs = options?.cutoffUtc
    ? Date.parse(options.cutoffUtc)
    : Date.parse(base.manifest.referenceTimestampUtc);

  const errors: string[] = [];
  const warnings: string[] = [];

  // Integrity check of comparison storage files when local object exists
  for (const [name, row] of comp.storage.entries()) {
    if (!row.localRelativePath) continue;
    const objAbs = safeResolveInside(path.resolve(comparisonDir), row.localRelativePath);
    if (fs.existsSync(objAbs) && row.sha256) {
      const digest = await sha256File(objAbs);
      if (digest.sha256 !== row.sha256) {
        errors.push(`Checksum divergente durante conciliação para arquivo do Storage: ${name}`);
      }
    }
  }

  let addedDocs = 0;
  let updatedDocs = 0;
  let deletedDocs = 0;
  let unchangedDocs = 0;
  let missingTimestampDocs = 0;
  let movedOrRelinkedDocs = 0;
  const deletedDocPaths: string[] = [];
  const movedOrRelinkedDetails: Array<{ path: string; field: string }> = [];
  const postCutoffNewPaths: string[] = [];

  const TRACKED_LINK_FIELDS = ["customerId", "companyId", "company", "department", "parentPath"];
  const CRITICAL_ROLLBACK_COLS = new Set([
    "orders",
    "finance",
    "payment_settlements",
    "payment_reconciliation_pending",
    "insumo_movements",
    "componente_movements",
  ]);

  for (const [docPath, compRec] of comp.docs.entries()) {
    if (!hasAnyTimestamp(compRec)) {
      missingTimestampDocs++;
    }

    const baseRec = base.docs.get(docPath);
    if (!baseRec) {
      addedDocs++;
      const latestMs = getDocLatestMs(compRec);
      const isAfterCutoff = Number.isFinite(cutoffMs) && (latestMs === null || latestMs >= cutoffMs);
      if (CRITICAL_ROLLBACK_COLS.has(compRec.collection) && isAfterCutoff) {
        postCutoffNewPaths.push(docPath);
      }
      continue;
    }

    // Detect link/ownership/department/parent movement
    let moved = false;
    for (const field of TRACKED_LINK_FIELDS) {
      const bVal = field === "parentPath" ? baseRec.parentPath : baseRec.data[field];
      const cVal = field === "parentPath" ? compRec.parentPath : compRec.data[field];
      if (JSON.stringify(bVal ?? null) !== JSON.stringify(cVal ?? null)) {
        movedOrRelinkedDetails.push({ path: docPath, field });
        moved = true;
      }
    }
    if (moved) movedOrRelinkedDocs++;

    if (stableJson(baseRec.data) !== stableJson(compRec.data) || moved) {
      updatedDocs++;
      const latestMs = getDocLatestMs(compRec);
      const isAfterCutoff = Number.isFinite(cutoffMs) && (latestMs === null || latestMs >= cutoffMs);
      if (CRITICAL_ROLLBACK_COLS.has(compRec.collection) && isAfterCutoff) {
        postCutoffNewPaths.push(docPath);
      }
    } else {
      unchangedDocs++;
    }
  }

  // Only detect deletions when comparison snapshot represents a FULL key-set (not delta-only).
  if (!options?.isIncrementalDeltaOnly) {
    for (const basePath of base.docs.keys()) {
      if (!comp.docs.has(basePath)) {
        deletedDocs++;
        deletedDocPaths.push(basePath);
      }
    }
  } else {
    warnings.push(
      "Comparação em modo delta-only: exclusões não podem ser inferidas apenas pelo delta. Execute uma reconciliação de chaves (full key-set) antes do cutover."
    );
  }

  if (missingTimestampDocs > 0) {
    warnings.push(
      `${missingTimestampDocs} registro(s) sem carimbo de data identificado: incluídos de forma conservadora para impedir perda silenciosa.`
    );
  }

  // Storage reconciliation
  let storageAdded = 0;
  let storageModified = 0;
  let storageDeleted = 0;
  let storageUnchanged = 0;
  const storageModifiedNames: string[] = [];
  const storageDeletedNames: string[] = [];

  for (const [name, cMeta] of comp.storage.entries()) {
    const bMeta = base.storage.get(name);
    if (!bMeta) {
      storageAdded++;
      continue;
    }
    const changed =
      (bMeta.sha256 && cMeta.sha256 && bMeta.sha256 !== cMeta.sha256) ||
      (bMeta.sizeBytes !== undefined && cMeta.sizeBytes !== undefined && bMeta.sizeBytes !== cMeta.sizeBytes) ||
      (bMeta.contentType && cMeta.contentType && bMeta.contentType !== cMeta.contentType);
    if (changed) {
      storageModified++;
      storageModifiedNames.push(name);
    } else {
      storageUnchanged++;
    }
  }

  if (!options?.isIncrementalDeltaOnly) {
    for (const name of base.storage.keys()) {
      if (!comp.storage.has(name)) {
        storageDeleted++;
        storageDeletedNames.push(name);
      }
    }
  }

  const report: ReconciliationReport = {
    reconciledAtUtc: new Date().toISOString(),
    baselineBackupId: base.manifest.backupId,
    baselineReferenceUtc: base.manifest.referenceTimestampUtc,
    deltaBackupId: comp.manifest.backupId,
    deltaReferenceUtc: comp.manifest.referenceTimestampUtc,
    passed: errors.length === 0,
    stats: {
      baselineDocsTotal: base.docs.size,
      comparisonDocsTotal: comp.docs.size,
      addedDocs,
      updatedDocs,
      deletedDocs,
      unchangedDocs,
      missingTimestampDocs,
      movedOrRelinkedDocs,
      postCutoffNewOrdersOrPayments: postCutoffNewPaths.length,
      storageBaselineCount: base.storage.size,
      storageComparisonCount: comp.storage.size,
      storageAdded,
      storageModified,
      storageDeleted,
      storageUnchanged,
      authUsersBaseline: base.authUids.size,
      authUsersComparison: comp.authUids.size,
    },
    deletedDocPaths,
    movedOrRelinkedDetails,
    postCutoffNewPaths,
    storageModifiedNames,
    storageDeletedNames,
    warnings,
    errors,
  };

  if (options?.outputReportPath) {
    const absOut = path.resolve(options.outputReportPath);
    fs.mkdirSync(path.dirname(absOut), { recursive: true, mode: 0o700 });
    fs.writeFileSync(absOut, JSON.stringify(report, null, 2), { encoding: "utf8", mode: 0o600 });
  }

  return report;
}

async function cli() {
  const args = process.argv.slice(2);
  let baselineDir = "";
  let comparisonDir = "";
  let deltaOnly = false;
  let cutoffUtc: string | null = null;
  let outPath: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--baseline" && args[i + 1]) baselineDir = args[++i];
    else if (arg === "--compare" && args[i + 1]) comparisonDir = args[++i];
    else if (arg === "--delta-only") deltaOnly = true;
    else if (arg === "--cutoff" && args[i + 1]) cutoffUtc = args[++i];
    else if (arg === "--output" && args[i + 1]) outPath = args[++i];
  }

  if (!baselineDir || !comparisonDir) {
    console.error(
      "Uso: npm run backup:reconcile -- --baseline <dir-base> --compare <dir-atual-ou-delta> [--delta-only] [--cutoff <ISO>] [--output <report.json>]"
    );
    process.exit(1);
  }

  const report = await reconcileBackups(baselineDir, comparisonDir, {
    isIncrementalDeltaOnly: deltaOnly,
    cutoffUtc,
    outputReportPath: outPath || path.join(comparisonDir, "reconciliation-report.json"),
  });

  console.log("=== RELATÓRIO DE CONCILIAÇÃO ORIGEM ↔ BACKUP ↔ DELTA ===");
  console.log(`Status: ${report.passed ? "ÍNTEGRO" : "DIVERGÊNCIA CRÍTICA"}`);
  console.log(`Docs: +${report.stats.addedDocs} | ~${report.stats.updatedDocs} | -${report.stats.deletedDocs} | =${report.stats.unchangedDocs}`);
  console.log(`Sem timestamp: ${report.stats.missingTimestampDocs} | Re-vinculados/movidos: ${report.stats.movedOrRelinkedDocs}`);
  console.log(`Novos pedidos/pagamentos pós-corte (rollback): ${report.stats.postCutoffNewOrdersOrPayments}`);
  console.log(`Storage: +${report.stats.storageAdded} | ~${report.stats.storageModified} | -${report.stats.storageDeleted}`);
  if (!report.passed) {
    console.error("Erros:", report.errors);
    process.exit(1);
  }
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  cli().catch((err) => {
    console.error("[ERRO CONCILIAÇÃO]", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
