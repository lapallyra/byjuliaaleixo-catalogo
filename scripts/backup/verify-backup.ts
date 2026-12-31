import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { HISTORICAL_COMPANY_IDS } from "./collections.js";
import type { BackupManifest } from "./export-firebase.js";
import {
  safeResolveInside,
  sha256File,
  type SerializedDocRecord,
} from "./serializer.js";

export interface VerificationReport {
  verifiedAtUtc: string;
  backupId: string;
  mode: string;
  referenceTimestampUtc: string;
  passed: boolean;
  stats: {
    artifactsChecked: number;
    missingArtifacts: number;
    corruptedArtifacts: number;
    duplicatePaths: number;
    invalidJsonLines: number;
    brokenReferences: number;
    missingStorageObjects: number;
    pjSharedCnpjGroups: number;
    pjMissingDepartmentWarnings: number;
    companyIdDistribution: Record<string, number>;
  };
  errors: string[];
  warnings: string[];
}

function readNdjsonLines<T>(filePath: string): { rows: T[]; invalidLines: number } {
  const raw = fs.readFileSync(filePath, "utf8");
  const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const rows: T[] = [];
  let invalidLines = 0;

  for (const line of lines) {
    try {
      rows.push(JSON.parse(line) as T);
    } catch {
      invalidLines++;
    }
  }
  return { rows, invalidLines };
}

function normalizeCnpj(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const digits = raw.replace(/\D/g, "");
  return digits.length === 14 ? digits : null;
}

export async function verifyBackupDirectory(backupDir: string): Promise<VerificationReport> {
  const absDir = path.resolve(backupDir);
  const manifestPath = safeResolveInside(absDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Manifesto não encontrado em: ${manifestPath}`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as BackupManifest;
  const errors: string[] = [];
  const warnings: string[] = [];

  if (manifest.schemaVersion !== 1 || !manifest.referenceTimestampUtc) {
    errors.push("Manifesto inválido: schemaVersion ou referenceTimestampUtc ausente.");
  }

  let missingArtifacts = 0;
  let corruptedArtifacts = 0;
  let duplicatePaths = 0;
  let invalidJsonLines = 0;
  let brokenReferences = 0;
  let missingStorageObjects = 0;

  const docsByCollection = new Map<string, Map<string, SerializedDocRecord>>();
  const seenDocPaths = new Set<string>();
  const storageMetaNames = new Set<string>();
  const companyIdDistribution: Record<string, number> = {};

  const recordCompany = (value: unknown) => {
    const key =
      typeof value === "string" && value.trim()
        ? value.trim().toLowerCase()
        : "(empty)";
    companyIdDistribution[key] = (companyIdDistribution[key] || 0) + 1;
    if (
      key !== "(empty)" &&
      !(HISTORICAL_COMPANY_IDS as readonly string[]).includes(key) &&
      !["all", "shared", "global", "company_1"].includes(key)
    ) {
      warnings.push(`Identificador companyId/company fora do conjunto histórico conhecido: ${key}`);
    }
  };

  for (const artifact of manifest.artifacts || []) {
    const absArtifact = safeResolveInside(absDir, artifact.relativePath);
    if (!fs.existsSync(absArtifact)) {
      missingArtifacts++;
      if (artifact.kind === "storage_object") missingStorageObjects++;
      errors.push(`Arquivo ausente: ${artifact.relativePath}`);
      continue;
    }

    const digest = await sha256File(absArtifact);
    if (digest.sha256 !== artifact.sha256 || digest.sizeBytes !== artifact.sizeBytes) {
      corruptedArtifacts++;
      errors.push(`Checksum/tamanho divergente: ${artifact.relativePath}`);
      continue;
    }

    if (artifact.kind === "firestore" || artifact.kind === "firestore_subcollection") {
      const { rows, invalidLines } = readNdjsonLines<SerializedDocRecord>(absArtifact);
      invalidJsonLines += invalidLines;
      if (invalidLines > 0) {
        errors.push(`Linhas JSON inválidas (${invalidLines}) em ${artifact.relativePath}`);
      }

      for (const row of rows) {
        if (!row.path || !row.id) {
          errors.push(`Registro sem path/id em ${artifact.relativePath}`);
          continue;
        }
        if (seenDocPaths.has(row.path)) {
          duplicatePaths++;
          errors.push(`Caminho de documento duplicado: ${row.path}`);
          continue;
        }
        seenDocPaths.add(row.path);

        const bucketKey = row.subcollection ? `${row.collection}__${row.subcollection}` : row.collection;
        let colMap = docsByCollection.get(bucketKey);
        if (!colMap) {
          colMap = new Map<string, SerializedDocRecord>();
          docsByCollection.set(bucketKey, colMap);
        }
        colMap.set(row.id, row);

        if (!row.subcollection) {
          if ("companyId" in row.data) recordCompany(row.data.companyId);
          else if ("company" in row.data) recordCompany(row.data.company);
        }
      }
    }

    if (artifact.kind === "storage_metadata") {
      const { rows, invalidLines } = readNdjsonLines<{ name: string; localRelativePath: string }>(absArtifact);
      invalidJsonLines += invalidLines;
      for (const row of rows) {
        storageMetaNames.add(row.name);
        const objAbs = safeResolveInside(absDir, row.localRelativePath);
        if (!fs.existsSync(objAbs)) {
          missingStorageObjects++;
          errors.push(`Objeto do Storage ausente localmente: ${row.name}`);
        }
      }
    }
  }

  // Referential integrity checks (no PII emitted)
  const customers = docsByCollection.get("customers") || new Map();
  const orders = docsByCollection.get("orders") || new Map();
  const orderVersions = docsByCollection.get("orders__versions") || new Map();
  const trackableLinks = docsByCollection.get("trackable_links") || new Map();
  const trackableEvents = docsByCollection.get("trackable_links__events") || new Map();
  const trackableUniques = docsByCollection.get("trackable_links__daily_uniques") || new Map();
  const personalizationFiles = docsByCollection.get("personalization_files") || new Map();
  const prodCats = docsByCollection.get("product_categories") || new Map();
  const prodSubs = docsByCollection.get("product_subcategories") || new Map();
  const prodTypes = docsByCollection.get("product_types") || new Map();
  const insumoCats = docsByCollection.get("insumo_categories") || new Map();
  const insumoSubs = docsByCollection.get("insumo_subcategories") || new Map();

  for (const order of orders.values()) {
    const cid = typeof order.data.customerId === "string" ? order.data.customerId.trim() : "";
    if (cid && customers.size > 0 && !customers.has(cid)) {
      brokenReferences++;
      errors.push(`Pedido ${order.id} referencia customerId inexistente: ${cid}`);
    }

    // Referência a arquivos de personalização pf_* em itens
    if (Array.isArray(order.data.items) && personalizationFiles.size > 0) {
      for (const item of order.data.items) {
        if (!item || typeof item !== "object") continue;
        const pValues = (item as Record<string, unknown>).personalizationValues;
        if (!pValues || typeof pValues !== "object") continue;
        for (const v of Object.values(pValues as Record<string, unknown>)) {
          if (typeof v !== "string") continue;
          const matches = v.match(/pf_[a-f0-9]{32}/g) || [];
          for (const fid of matches) {
            if (!personalizationFiles.has(fid)) {
              brokenReferences++;
              errors.push(`Pedido ${order.id} referencia arquivo de personalização ausente: ${fid}`);
            }
          }
        }
      }
    }
  }

  for (const ver of orderVersions.values()) {
    const parentId = ver.parentPath?.split("/").pop();
    if (parentId && orders.size > 0 && !orders.has(parentId)) {
      brokenReferences++;
      errors.push(`Versão de pedido órfã (${ver.path}): pedido pai ${parentId} ausente`);
    }
  }

  for (const ev of [...trackableEvents.values(), ...trackableUniques.values()]) {
    const parentCode = ev.parentPath?.split("/").pop();
    if (parentCode && trackableLinks.size > 0 && !trackableLinks.has(parentCode)) {
      brokenReferences++;
      errors.push(`Registro de link rastreável órfão (${ev.path}): link pai ${parentCode} ausente`);
    }
  }

  for (const sub of prodSubs.values()) {
    const catId = typeof sub.data.categoryId === "string" ? sub.data.categoryId : "";
    if (catId && prodCats.size > 0 && !prodCats.has(catId)) {
      brokenReferences++;
      errors.push(`product_subcategories/${sub.id} referencia categoryId ausente: ${catId}`);
    }
  }

  for (const typ of prodTypes.values()) {
    const subId = typeof typ.data.subcategoryId === "string" ? typ.data.subcategoryId : "";
    if (subId && prodSubs.size > 0 && !prodSubs.has(subId)) {
      brokenReferences++;
      errors.push(`product_types/${typ.id} referencia subcategoryId ausente: ${subId}`);
    }
  }

  for (const sub of insumoSubs.values()) {
    const catId = typeof sub.data.categoryId === "string" ? sub.data.categoryId : "";
    if (catId && insumoCats.size > 0 && !insumoCats.has(catId)) {
      brokenReferences++;
      errors.push(`insumo_subcategories/${sub.id} referencia categoryId ausente: ${catId}`);
    }
  }

  // Validação específica de departamentos PJ compartilhando CNPJ (sem expor o CNPJ)
  const cnpjBuckets = new Map<string, SerializedDocRecord[]>();
  for (const cust of customers.values()) {
    const cnpj = normalizeCnpj(cust.data.cpfCnpj ?? cust.data.cnpj);
    if (!cnpj) continue;
    const list = cnpjBuckets.get(cnpj) || [];
    list.push(cust);
    cnpjBuckets.set(cnpj, list);
  }

  let pjSharedCnpjGroups = 0;
  let pjMissingDepartmentWarnings = 0;
  for (const group of cnpjBuckets.values()) {
    if (group.length > 1) {
      pjSharedCnpjGroups++;
      const withoutDept = group.filter(
        (c) => typeof c.data.department !== "string" || !c.data.department.trim()
      ).length;
      if (withoutDept > 0) {
        pjMissingDepartmentWarnings += withoutDept;
        warnings.push(
          `Grupo PJ com CNPJ compartilhado (${group.length} registros) possui ${withoutDept} registro(s) sem campo 'department' preenchido.`
        );
      }
    }
  }

  const passed =
    errors.length === 0 &&
    missingArtifacts === 0 &&
    corruptedArtifacts === 0 &&
    duplicatePaths === 0 &&
    invalidJsonLines === 0 &&
    brokenReferences === 0 &&
    missingStorageObjects === 0;

  const report: VerificationReport = {
    verifiedAtUtc: new Date().toISOString(),
    backupId: manifest.backupId,
    mode: manifest.mode,
    referenceTimestampUtc: manifest.referenceTimestampUtc,
    passed,
    stats: {
      artifactsChecked: (manifest.artifacts || []).length,
      missingArtifacts,
      corruptedArtifacts,
      duplicatePaths,
      invalidJsonLines,
      brokenReferences,
      missingStorageObjects,
      pjSharedCnpjGroups,
      pjMissingDepartmentWarnings,
      companyIdDistribution,
    },
    errors,
    warnings,
  };

  const reportPath = safeResolveInside(absDir, "verification-report.json");
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), { encoding: "utf8", mode: 0o600 });
  return report;
}

async function cli() {
  const targetDir = process.argv[2];
  if (!targetDir) {
    console.error("Uso: npm run backup:verify -- <caminho-do-backup>");
    process.exit(1);
  }
  const report = await verifyBackupDirectory(targetDir);
  console.log("=== RELATÓRIO DE VERIFICAÇÃO DE BACKUP ===");
  console.log(`Backup ID: ${report.backupId}`);
  console.log(`Status: ${report.passed ? "VALIDADO" : "FALHA NA VALIDAÇÃO"}`);
  console.log(`Artefatos verificados: ${report.stats.artifactsChecked}`);
  console.log(`Ausentes: ${report.stats.missingArtifacts} | Corrompidos: ${report.stats.corruptedArtifacts}`);
  console.log(`Duplicados: ${report.stats.duplicatePaths} | Referências quebradas: ${report.stats.brokenReferences}`);
  console.log(`Grupos PJ CNPJ compartilhado: ${report.stats.pjSharedCnpjGroups}`);
  if (report.errors.length > 0) {
    console.error("Erros detectados:", report.errors.slice(0, 20));
    process.exit(1);
  }
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  cli().catch((err) => {
    console.error("[ERRO VERIFICAÇÃO]", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
