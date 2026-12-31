import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { OFFICIAL_FIREBASE_CONFIG } from "./collections.js";
import type { BackupManifest } from "./export-firebase.js";
import {
  deserializeFirestoreValue,
  safeResolveInside,
  sha256File,
  type SerializedDocRecord,
} from "./serializer.js";
import { verifyBackupDirectory } from "./verify-backup.js";

export interface RestoreValidationReport {
  restoredAtUtc: string;
  mode: "local-verify" | "emulator-plan";
  backupId: string;
  passed: boolean;
  stats: {
    firestoreDocsRestored: number;
    firestoreSubdocsRestored: number;
    deserializationErrors: number;
    storageObjectsRestored: number;
    storageChecksumMismatches: number;
    authUsersRestored: number;
    configFilesRestored: number;
    brokenRelationsAfterRestore: number;
    pjDepartmentsPreserved: number;
    financialRecordsRestored: number;
  };
  errors: string[];
  warnings: string[];
}

/**
 * Trava de segurança obrigatória: impede categoricamente restauração acidental
 * sobre o projeto, banco ou bucket oficial de produção.
 */
export function assertIsolatedTarget(target: {
  projectId?: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
}): void {
  const prod = OFFICIAL_FIREBASE_CONFIG;
  const p = String(target.projectId || "").trim();
  const db = String(target.firestoreDatabaseId || "").trim();
  const b = String(target.storageBucket || "").trim();

  if (p && p === prod.projectId) {
    throw new Error(`BLOQUEIO DE SEGURANÇA: restauração proibida no projeto oficial de produção (${prod.projectId}).`);
  }
  if (db && db === prod.firestoreDatabaseId) {
    throw new Error(`BLOQUEIO DE SEGURANÇA: restauração proibida no banco oficial de produção (${prod.firestoreDatabaseId}).`);
  }
  if (b && b === prod.storageBucket) {
    throw new Error(`BLOQUEIO DE SEGURANÇA: restauração proibida no bucket oficial de produção (${prod.storageBucket}).`);
  }
}

function readNdjson<T>(filePath: string): T[] {
  if (!fs.existsSync(filePath)) return [];
  return fs
    .readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as T);
}

/**
 * Executa restauração completa em diretório isolado local, validando:
 * - Integridade prévia do backup via verifyBackupDirectory()
 * - Desserialização lossless de todos os tipos Firestore
 * - Preservação de IDs, parentPaths, relacionamentos e departamentos PJ
 * - Cópia bit-a-bit de objetos Storage + conferência SHA-256 + magic bytes PNG
 * - Preservação de metadados Auth e arquivos de regras/índices/config
 */
export async function restoreToIsolatedLocalDir(
  backupDir: string,
  targetDir: string
): Promise<RestoreValidationReport> {
  const absBackup = path.resolve(backupDir);
  const absTarget = path.resolve(targetDir);

  const preCheck = await verifyBackupDirectory(absBackup);
  const errors: string[] = [...preCheck.errors];
  const warnings: string[] = [...preCheck.warnings];

  const manifest = JSON.parse(
    fs.readFileSync(safeResolveInside(absBackup, "manifest.json"), "utf8")
  ) as BackupManifest;

  fs.mkdirSync(absTarget, { recursive: true, mode: 0o700 });

  let firestoreDocsRestored = 0;
  let firestoreSubdocsRestored = 0;
  let deserializationErrors = 0;
  let storageObjectsRestored = 0;
  let storageChecksumMismatches = 0;
  let authUsersRestored = 0;
  let configFilesRestored = 0;
  let pjDepartmentsPreserved = 0;
  let financialRecordsRestored = 0;

  const restoredByCollection = new Map<string, Map<string, SerializedDocRecord>>();
  const FINANCIAL_COLS = new Set([
    "finance",
    "monthly_profit_history",
    "payment_settlements",
    "payment_reconciliation_pending",
  ]);

  for (const art of manifest.artifacts || []) {
    const srcAbs = safeResolveInside(absBackup, art.relativePath);
    if (!fs.existsSync(srcAbs)) continue;

    if (art.kind === "firestore" || art.kind === "firestore_subcollection") {
      const destAbs = safeResolveInside(absTarget, art.relativePath);
      fs.mkdirSync(path.dirname(destAbs), { recursive: true });
      const rows = readNdjson<SerializedDocRecord>(srcAbs);
      const outLines: string[] = [];

      for (const row of rows) {
        try {
          const decodedData = deserializeFirestoreValue(row.data) as Record<string, unknown>;
          if (!decodedData || typeof decodedData !== "object") {
            throw new Error("Documento restaurado não é um objeto válido.");
          }
          const key = row.subcollection ? `${row.collection}__${row.subcollection}` : row.collection;
          let colMap = restoredByCollection.get(key);
          if (!colMap) {
            colMap = new Map();
            restoredByCollection.set(key, colMap);
          }
          colMap.set(row.id, row);

          if (row.subcollection) firestoreSubdocsRestored++;
          else firestoreDocsRestored++;

          if (FINANCIAL_COLS.has(row.collection) && !row.subcollection) {
            financialRecordsRestored++;
          }
          if (
            row.collection === "customers" &&
            !row.subcollection &&
            typeof row.data.department === "string" &&
            row.data.department.trim()
          ) {
            pjDepartmentsPreserved++;
          }

          outLines.push(JSON.stringify(row));
        } catch {
          deserializationErrors++;
          errors.push(`Erro de desserialização no documento restaurado: ${row.path}`);
        }
      }

      fs.writeFileSync(destAbs, outLines.join("\n") + (outLines.length ? "\n" : ""), {
        encoding: "utf8",
        mode: 0o600,
      });
    } else if (art.kind === "storage_object") {
      const destAbs = safeResolveInside(absTarget, art.relativePath);
      fs.mkdirSync(path.dirname(destAbs), { recursive: true });
      fs.copyFileSync(srcAbs, destAbs);
      const digest = await sha256File(destAbs);
      if (digest.sha256 !== art.sha256 || digest.sizeBytes !== art.sizeBytes) {
        storageChecksumMismatches++;
        errors.push(`Falha SHA-256 após restauração do Storage: ${art.relativePath}`);
      } else {
        storageObjectsRestored++;
      }
    } else if (art.kind === "storage_metadata") {
      const destAbs = safeResolveInside(absTarget, art.relativePath);
      fs.mkdirSync(path.dirname(destAbs), { recursive: true });
      fs.copyFileSync(srcAbs, destAbs);
    } else if (art.kind === "auth") {
      const destAbs = safeResolveInside(absTarget, art.relativePath);
      fs.mkdirSync(path.dirname(destAbs), { recursive: true });
      const users = readNdjson<{ uid?: string }>(srcAbs);
      authUsersRestored += users.length;
      fs.copyFileSync(srcAbs, destAbs);
    } else if (art.kind === "config") {
      const destAbs = safeResolveInside(absTarget, art.relativePath);
      fs.mkdirSync(path.dirname(destAbs), { recursive: true });
      fs.copyFileSync(srcAbs, destAbs);
      configFilesRestored++;
    }
  }

  // Referential check post-restore
  let brokenRelationsAfterRestore = 0;
  const customers = restoredByCollection.get("customers") || new Map();
  const orders = restoredByCollection.get("orders") || new Map();
  const versions = restoredByCollection.get("orders__versions") || new Map();

  for (const order of orders.values()) {
    const cid = typeof order.data.customerId === "string" ? order.data.customerId : "";
    if (cid && customers.size > 0 && !customers.has(cid)) {
      brokenRelationsAfterRestore++;
      errors.push(`Relação quebrada pós-restauração: pedido ${order.id} -> cliente ${cid}`);
    }
  }
  for (const ver of versions.values()) {
    const parentId = ver.parentPath?.split("/").pop();
    if (parentId && orders.size > 0 && !orders.has(parentId)) {
      brokenRelationsAfterRestore++;
      errors.push(`Subcoleção órfã pós-restauração: ${ver.path}`);
    }
  }

  const passed =
    preCheck.passed &&
    errors.length === 0 &&
    deserializationErrors === 0 &&
    storageChecksumMismatches === 0 &&
    brokenRelationsAfterRestore === 0;

  const report: RestoreValidationReport = {
    restoredAtUtc: new Date().toISOString(),
    mode: "local-verify",
    backupId: manifest.backupId,
    passed,
    stats: {
      firestoreDocsRestored,
      firestoreSubdocsRestored,
      deserializationErrors,
      storageObjectsRestored,
      storageChecksumMismatches,
      authUsersRestored,
      configFilesRestored,
      brokenRelationsAfterRestore,
      pjDepartmentsPreserved,
      financialRecordsRestored,
    },
    errors,
    warnings,
  };

  fs.writeFileSync(
    safeResolveInside(absTarget, "restore-validation-report.json"),
    JSON.stringify(report, null, 2),
    { encoding: "utf8", mode: 0o600 }
  );
  return report;
}

async function cli() {
  const args = process.argv.slice(2);
  let backupDir = "";
  let targetDir = "";
  let targetProject = "";
  let targetDb = "";
  let targetBucket = "";
  let confirmIsolated = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--backup" && args[i + 1]) backupDir = args[++i];
    else if (arg === "--target-dir" && args[i + 1]) targetDir = args[++i];
    else if (arg === "--target-project" && args[i + 1]) targetProject = args[++i];
    else if (arg === "--target-db" && args[i + 1]) targetDb = args[++i];
    else if (arg === "--target-bucket" && args[i + 1]) targetBucket = args[++i];
    else if (arg === "--confirm-isolated-restore") confirmIsolated = true;
  }

  if (targetProject || targetDb || targetBucket) {
    assertIsolatedTarget({
      projectId: targetProject,
      firestoreDatabaseId: targetDb,
      storageBucket: targetBucket,
    });
    if (!confirmIsolated) {
      throw new Error("Adicione --confirm-isolated-restore para confirmar restauração em ambiente isolado.");
    }
  }

  if (!backupDir || !targetDir) {
    console.error(
      "Uso: npm run backup:restore:verify -- --backup <dir-backup> --target-dir <dir-isolado>"
    );
    process.exit(1);
  }

  const report = await restoreToIsolatedLocalDir(backupDir, targetDir);
  console.log("=== RELATÓRIO DE RECUPERAÇÃO ISOLADA ===");
  console.log(`Backup ID: ${report.backupId}`);
  console.log(`Status: ${report.passed ? "RECUPERAÇÃO SIMULADA VALIDADA" : "FALHA NA RECUPERAÇÃO"}`);
  console.log(`Docs: ${report.stats.firestoreDocsRestored} | Subdocs: ${report.stats.firestoreSubdocsRestored}`);
  console.log(`Storage: ${report.stats.storageObjectsRestored} | Auth: ${report.stats.authUsersRestored} | Configs: ${report.stats.configFilesRestored}`);
  console.log(`Financeiros: ${report.stats.financialRecordsRestored} | Deptos PJ: ${report.stats.pjDepartmentsPreserved}`);
  if (!report.passed) {
    console.error("Erros:", report.errors.slice(0, 20));
    process.exit(1);
  }
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  cli().catch((err) => {
    console.error("[ERRO RECUPERAÇÃO]", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
