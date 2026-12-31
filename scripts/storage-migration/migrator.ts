import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import {
  SUPABASE_STORAGE_BUCKETS,
  type StorageBucketId,
} from "../../apps/api/src/db/rlsCatalog.js";
import * as schema from "../../apps/api/src/db/schema.js";
import { LEGACY_STORAGE_MAPPING_COLLECTION } from "../../apps/api/src/services/storageMigrationCompatService.js";
import { sha256Buffer } from "../backup/serializer.js";
import {
  OFFICIAL_FIREBASE_STORAGE_BUCKET,
  buildLegacyFirebaseUrls,
  inspectAndClassifyBackupObject,
  normalizeRawFirebasePath,
  parseFirebaseStorageUrl,
} from "./classifier.js";
import {
  STORAGE_MIGRATION_ENGINE_VERSION,
  type BackupStorageMetadataRecord,
  type StorageBucketStats,
  type StorageDbContextHints,
  type StorageDivergenceCategory,
  type StorageDivergenceRecord,
  type StorageDivergenceSeverity,
  type StorageMigratedObjectMapping,
  type StorageMigrationCheckpoint,
  type StorageMigrationManifest,
  type StorageMigrationOptions,
} from "./types.js";

const ALL_BUCKET_IDS = Object.keys(SUPABASE_STORAGE_BUCKETS) as StorageBucketId[];

function writePrivateJsonAtomic(filePath: string, payload: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + "\n", {
    encoding: "utf8",
    mode: 0o600,
  });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Em alguns filesystems virtuais chmod pode ser no-op
  }
}

function readBackupManifestMeta(backupDir: string): {
  backupId: string;
  storageBucket: string;
} {
  const manifestPath = path.join(backupDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Manifesto do backup não encontrado em: ${manifestPath}`);
  }
  const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
    backupId?: string;
    source?: { storageBucket?: string };
  };
  return {
    backupId: parsed.backupId || path.basename(backupDir),
    storageBucket: parsed.source?.storageBucket || OFFICIAL_FIREBASE_STORAGE_BUCKET,
  };
}

export function readStorageMetadataNdjson(backupDir: string): BackupStorageMetadataRecord[] {
  const metaPath = path.join(backupDir, "storage", "metadata.ndjson");
  if (!fs.existsSync(metaPath)) {
    throw new Error(`Metadados de Storage não encontrados em: ${metaPath}`);
  }
  const raw = fs.readFileSync(metaPath, "utf8");
  const records: BackupStorageMetadataRecord[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    records.push(JSON.parse(trimmed) as BackupStorageMetadataRecord);
  }
  return records;
}

function initBucketStats(): Record<StorageBucketId, StorageBucketStats> {
  const out = {} as Record<StorageBucketId, StorageBucketStats>;
  for (const bucketId of ALL_BUCKET_IDS) {
    out[bucketId] = {
      bucketId,
      isPrivate: !SUPABASE_STORAGE_BUCKETS[bucketId].publicRead,
      objectsCount: 0,
      uploadedCount: 0,
      skippedUnchangedCount: 0,
      deduplicatedCount: 0,
      totalBytes: 0,
      pngWithAlphaCount: 0,
      webpWithAlphaCount: 0,
      pdfCount: 0,
    };
  }
  return out;
}

async function collectDbContextHints(
  db: StorageMigrationOptions["db"]
): Promise<{
  hints: StorageDbContextHints;
  existingMappingsByFirebasePath: Map<
    string,
    { bucketId: StorageBucketId; objectPath: string; sha256: string }
  >;
}> {
  const hints: StorageDbContextHints = {
    ownerUidByFirebasePath: new Map(),
    orderIdByFirebasePath: new Map(),
    fileIdByFirebasePath: new Map(),
  };
  const existingMappingsByFirebasePath = new Map<
    string,
    { bucketId: StorageBucketId; objectPath: string; sha256: string }
  >();
  if (!db) return { hints, existingMappingsByFirebasePath };

  try {
    // 1. Recupera mapeamentos storage/objects já persistidos (estabilidade em reexecuções e incrementais)
    const legacyRows = await db
      .select()
      .from(schema.legacyFirebaseMappings)
      .where(
        eq(
          schema.legacyFirebaseMappings.firebaseCollection,
          LEGACY_STORAGE_MAPPING_COLLECTION
        )
      );
    for (const row of legacyRows) {
      const fbKey = normalizeRawFirebasePath(row.firebaseDocId);
      const meta = (row.metadata || {}) as Record<string, unknown>;
      const bId = String(meta.bucketId || "") as StorageBucketId;
      const oPath = String(meta.objectPath || "");
      const sha = String(meta.sha256 || "");
      if (bId in SUPABASE_STORAGE_BUCKETS && oPath) {
        existingMappingsByFirebasePath.set(fbKey, {
          bucketId: bId,
          objectPath: oPath,
          sha256: sha,
        });
      }
      if (typeof meta.ownerCustomerUid === "string" && meta.ownerCustomerUid) {
        hints.ownerUidByFirebasePath.set(fbKey, meta.ownerCustomerUid);
      }
      if (typeof meta.orderId === "string" && meta.orderId) {
        hints.orderIdByFirebasePath.set(fbKey, meta.orderId);
      }
      if (typeof meta.fileId === "string" && meta.fileId) {
        hints.fileIdByFirebasePath.set(fbKey, meta.fileId);
      }
    }

    // 2. Enriquecimento adicional a partir de personalization_files e order_item_personalizations
    const pFiles = await db.select().from(schema.personalizationFiles);
    const pFileById = new Map(pFiles.map((row) => [row.id, row]));
    for (const row of pFiles) {
      const parsed = parseFirebaseStorageUrl(row.storagePath);
      const pathKey = parsed.objectPath ? normalizeRawFirebasePath(parsed.objectPath) : null;
      if (pathKey && row.fileId && !hints.fileIdByFirebasePath.has(pathKey)) {
        hints.fileIdByFirebasePath.set(pathKey, row.fileId);
      }
    }

    const orderPers = await db.select().from(schema.orderItemPersonalizations);
    for (const row of orderPers) {
      if (row.fileId) {
        const pf = pFileById.get(row.fileId);
        if (pf) {
          const parsed = parseFirebaseStorageUrl(pf.storagePath);
          const pathKey = parsed.objectPath ? normalizeRawFirebasePath(parsed.objectPath) : null;
          if (pathKey && !hints.orderIdByFirebasePath.has(pathKey)) {
            hints.orderIdByFirebasePath.set(pathKey, row.orderId);
          }
        }
      }
      if (row.fileUrlSnapshot) {
        const parsedSnap = parseFirebaseStorageUrl(row.fileUrlSnapshot);
        if (parsedSnap.objectPath) {
          const key = normalizeRawFirebasePath(parsedSnap.objectPath);
          if (!hints.orderIdByFirebasePath.has(key)) {
            hints.orderIdByFirebasePath.set(key, row.orderId);
          }
        }
      }
    }
  } catch {
    // Em dry-run sem tabelas populadas, segue apenas com metadados do backup
  }

  return { hints, existingMappingsByFirebasePath };
}

function shouldIncludeBySince(
  record: BackupStorageMetadataRecord,
  sinceMs: number | null
): boolean {
  if (sinceMs === null) return true;
  const timestamps = [record.updated, record.timeCreated]
    .map((v) => (v ? Date.parse(v) : NaN))
    .filter((ms) => Number.isFinite(ms));
  if (timestamps.length === 0) return true;
  return Math.max(...timestamps) >= sinceMs;
}

export class StorageMigrationSimulatedCrashError extends Error {
  constructor(public readonly crashedAfterIndex: number) {
    super(`Interrupção simulada controlada após o índice ${crashedAfterIndex}.`);
    this.name = "StorageMigrationSimulatedCrashError";
  }
}

/**
 * Executa a migração integral, retomável, incremental, idempotente e byte a byte
 * dos objetos do backup do Firebase Storage para os 4 buckets do Supabase Storage.
 */
export async function runStorageMigration(
  options: StorageMigrationOptions,
  referenceUpdater?: (params: {
    db: NonNullable<StorageMigrationOptions["db"]>;
    mappings: StorageMigratedObjectMapping[];
    firebaseBucketName: string;
    dryRun: boolean;
    addDivergence: (
      severity: StorageDivergenceSeverity,
      category: StorageDivergenceCategory,
      firebasePath: string,
      reason: string,
      resolution: string,
      originalMetadata: Record<string, unknown>
    ) => void;
  }) => Promise<StorageMigrationManifest["referenceUpdate"]>
): Promise<StorageMigrationManifest> {
  const startedAt = new Date().toISOString();
  fs.mkdirSync(options.reportDir, { recursive: true, mode: 0o700 });

  const checkpointPath =
    options.checkpointPath ||
    path.join(options.reportDir, "storage-migration-checkpoint.json");
  const manifestPath = path.join(options.reportDir, "storage-migration-manifest.json");
  const divergenceReportPath = path.join(
    options.reportDir,
    "storage-divergence-report.json"
  );

  const backupMeta = readBackupManifestMeta(options.backupDir);
  const firebaseBucketName = options.firebaseBucketName || backupMeta.storageBucket;
  const rawRecords = readStorageMetadataNdjson(options.backupDir);

  const sinceMs = options.sinceUtc ? Date.parse(options.sinceUtc) : null;
  if (options.sinceUtc && !Number.isFinite(sinceMs)) {
    throw new Error(`Parâmetro --since inválido: ${options.sinceUtc}`);
  }

  let resumedFromCheckpoint = false;
  let checkpoint: StorageMigrationCheckpoint;

  if (options.resume && fs.existsSync(checkpointPath)) {
    const loaded = JSON.parse(
      fs.readFileSync(checkpointPath, "utf8")
    ) as StorageMigrationCheckpoint;
    if (loaded.backupId === backupMeta.backupId) {
      checkpoint = {
        ...loaded,
        updatedAt: new Date().toISOString(),
        status: "running",
      };
      resumedFromCheckpoint = true;
    } else {
      checkpoint = createFreshCheckpoint(options, backupMeta.backupId, startedAt);
    }
  } else {
    checkpoint = createFreshCheckpoint(options, backupMeta.backupId, startedAt);
  }

  const dryRun = Boolean(options.dryRun);
  const verifyPostUploadBytes = options.verifyPostUploadBytes ?? true;

  if (!dryRun) {
    await options.adapter.ensureBuckets();
  }

  const { hints: dbHints, existingMappingsByFirebasePath } =
    await collectDbContextHints(options.db);
  const divergences: StorageDivergenceRecord[] = [];
  let divCounter = 0;

  const addDivergence = (
    severity: StorageDivergenceSeverity,
    category: StorageDivergenceCategory,
    firebasePath: string,
    reason: string,
    resolution: string,
    originalMetadata: Record<string, unknown>,
    localRelativePath: string | null = null
  ) => {
    divCounter += 1;
    divergences.push({
      id: `stdiv_${String(divCounter).padStart(4, "0")}`,
      severity,
      category,
      firebasePath,
      localRelativePath,
      reason,
      resolution,
      detectedAt: new Date().toISOString(),
      originalMetadata,
    });
  };

  const bucketStats = initBucketStats();
  const mappings: StorageMigratedObjectMapping[] = [];
  const seenFirebasePaths = new Set<string>();
  // Deduplicação de conteúdo idêntico dentro do mesmo bucket: `${bucketId}:${sha256}` -> canonical mapping
  const canonicalByBucketSha = new Map<string, StorageMigratedObjectMapping>();

  let filteredOutBySince = 0;
  let totalUploaded = 0;
  let totalSkippedUnchanged = 0;
  let totalDeduplicatedAliases = 0;
  let totalBytesTransferred = 0;
  let totalBytesVerified = 0;
  let pngWithAlphaPreserved = 0;
  let webpWithAlphaPreserved = 0;
  let postUploadIntegrityVerified = 0;

  if (!dryRun) {
    writePrivateJsonAtomic(checkpointPath, checkpoint);
  }

  for (let idx = 0; idx < rawRecords.length; idx++) {
    const record = rawRecords[idx];
    const normalizedPath = normalizeRawFirebasePath(record.name);

    if (seenFirebasePaths.has(normalizedPath)) {
      addDivergence(
        "warning",
        "duplicate_reference_deduped",
        normalizedPath,
        "Entrada duplicada no metadata.ndjson para o mesmo caminho Firebase.",
        "Entrada duplicada ignorada preservando o mapeamento canônico único.",
        record as unknown as Record<string, unknown>,
        record.localRelativePath
      );
      continue;
    }
    seenFirebasePaths.add(normalizedPath);

    if (!shouldIncludeBySince(record, sinceMs)) {
      filteredOutBySince += 1;
      continue;
    }

    const inspection = inspectAndClassifyBackupObject({
      backupDir: options.backupDir,
      record,
      dbHints,
    });

    if (inspection.ok === false) {
      const failure = inspection;
      addDivergence(
        "quarantined",
        failure.category,
        normalizedPath,
        failure.reason,
        "Arquivo isolado em quarentena no relatório privado de conferência; não enviado ao Supabase Storage.",
        record as unknown as Record<string, unknown>,
        record.localRelativePath
      );
      if (!checkpoint.quarantinedPaths.includes(normalizedPath)) {
        checkpoint.quarantinedPaths.push(normalizedPath);
      }
      if (!dryRun) {
        checkpoint.updatedAt = new Date().toISOString();
        writePrivateJsonAtomic(checkpointPath, checkpoint);
      }
      continue;
    }

    for (const warn of inspection.warnings) {
      addDivergence(
        "warning",
        "classification_fallback_warning",
        normalizedPath,
        warn,
        "Arquivo migrado normalmente e registrado para conferência.",
        record as unknown as Record<string, unknown>,
        record.localRelativePath
      );
    }

    const { buffer, inspected, classification } = inspection;
    const allowDedup = !classification.isPrivate;
    const dedupKey = `${classification.bucketId}:${inspected.sha256}`;
    const existingCanonical = allowDedup ? canonicalByBucketSha.get(dedupKey) : undefined;
    const priorDbMapping = existingMappingsByFirebasePath.get(normalizedPath);
    const priorCpMapping = checkpoint.completedPaths[normalizedPath];

    let finalObjectPath = classification.objectPath;
    if (
      priorDbMapping &&
      priorDbMapping.bucketId === classification.bucketId &&
      priorDbMapping.sha256 === inspected.sha256
    ) {
      finalObjectPath = priorDbMapping.objectPath;
    } else if (
      priorCpMapping &&
      priorCpMapping.bucketId === classification.bucketId &&
      priorCpMapping.sha256 === inspected.sha256
    ) {
      finalObjectPath = priorCpMapping.objectPath;
    }
    let uploadAction: StorageMigratedObjectMapping["uploadAction"];
    let verifiedPostUpload = false;

    if (existingCanonical && existingCanonical.firebasePath !== normalizedPath) {
      // Conteúdo idêntico (mesmo SHA-256) dentro do mesmo bucket -> reaproveita o objeto canônico sem upload duplicado
      finalObjectPath = existingCanonical.objectPath;
      uploadAction = "deduplicated_alias";
      verifiedPostUpload = existingCanonical.verifiedPostUpload;
      totalDeduplicatedAliases += 1;
      bucketStats[classification.bucketId].deduplicatedCount += 1;
      addDivergence(
        "warning",
        "duplicate_reference_deduped",
        normalizedPath,
        `Conteúdo binário idêntico (SHA-256 ${inspected.sha256.slice(0, 12)}...) ao objeto '${existingCanonical.firebasePath}' no mesmo bucket '${classification.bucketId}'.`,
        `Referência deduplicada apontando para o objeto canônico '${classification.bucketId}/${finalObjectPath}' sem duplicação de storage.`,
        {
          firebasePath: normalizedPath,
          canonicalFirebasePath: existingCanonical.firebasePath,
          canonicalTarget: `${classification.bucketId}/${finalObjectPath}`,
          sha256: inspected.sha256,
        },
        record.localRelativePath
      );
    } else if (dryRun) {
      uploadAction = "dry_run";
      verifiedPostUpload = false;
    } else {
      // Verifica checkpoint ou objeto já presente no destino com mesmo SHA-256 (idempotência + retomada)
      const head = await options.adapter.headObject(
        classification.bucketId,
        finalObjectPath
      );
      const cpEntry = checkpoint.completedPaths[normalizedPath];
      const alreadyMatching =
        head.exists &&
        head.sizeBytes === inspected.sizeBytes &&
        (head.sha256 === inspected.sha256 ||
          (cpEntry &&
            cpEntry.bucketId === classification.bucketId &&
            cpEntry.objectPath === finalObjectPath &&
            cpEntry.sha256 === inspected.sha256));

      if (alreadyMatching) {
        uploadAction = "skipped_unchanged";
        totalSkippedUnchanged += 1;
        bucketStats[classification.bucketId].skippedUnchangedCount += 1;
        if (verifyPostUploadBytes) {
          const readBack = await options.adapter.readObjectBytes(
            classification.bucketId,
            finalObjectPath
          );
          const readBackSha = sha256Buffer(readBack);
          if (readBackSha !== inspected.sha256 || readBack.length !== inspected.sizeBytes) {
            addDivergence(
              "error",
              "upload_readback_mismatch",
              normalizedPath,
              `Objeto existente no destino corrompido: esperado SHA-256 ${inspected.sha256}, lido ${readBackSha}.`,
              "Reenviando objeto íntegro a partir do backup validado.",
              { expectedSha256: inspected.sha256, actualSha256: readBackSha },
              record.localRelativePath
            );
            await options.adapter.putObject({
              bucketId: classification.bucketId,
              objectPath: finalObjectPath,
              buffer,
              contentType: inspected.mime,
              sha256: inspected.sha256,
            });
            const recheck = await options.adapter.readObjectBytes(
              classification.bucketId,
              finalObjectPath
            );
            if (sha256Buffer(recheck) !== inspected.sha256) {
              throw new Error(
                `Falha crítica de integridade pós-reenvio para ${classification.bucketId}/${finalObjectPath}.`
              );
            }
          }
          verifiedPostUpload = true;
          postUploadIntegrityVerified += 1;
          totalBytesVerified += inspected.sizeBytes;
        }
      } else {
        await options.adapter.putObject({
          bucketId: classification.bucketId,
          objectPath: finalObjectPath,
          buffer,
          contentType: inspected.mime,
          sha256: inspected.sha256,
          metadata: {
            firebasePath: normalizedPath,
            category: classification.category,
            preservesAlpha: String(inspected.preservesAlpha),
          },
        });
        uploadAction = "uploaded";
        totalUploaded += 1;
        totalBytesTransferred += inspected.sizeBytes;
        bucketStats[classification.bucketId].uploadedCount += 1;

        if (verifyPostUploadBytes) {
          const readBack = await options.adapter.readObjectBytes(
            classification.bucketId,
            finalObjectPath
          );
          const readBackSha = sha256Buffer(readBack);
          if (readBackSha !== inspected.sha256 || readBack.length !== inspected.sizeBytes) {
            addDivergence(
              "error",
              "upload_readback_mismatch",
              normalizedPath,
              `Divergência SHA-256 após upload: esperado ${inspected.sha256} (${inspected.sizeBytes} bytes), lido ${readBackSha} (${readBack.length} bytes).`,
              "Objeto marcado em divergência crítica; checkpoint não avançado para este item.",
              {
                expectedSha256: inspected.sha256,
                actualSha256: readBackSha,
                bucketId: classification.bucketId,
                objectPath: finalObjectPath,
              },
              record.localRelativePath
            );
            continue;
          }
          verifiedPostUpload = true;
          postUploadIntegrityVerified += 1;
          totalBytesVerified += inspected.sizeBytes;
        }
      }
    }

    const publicUrl = classification.isPrivate
      ? null
      : options.adapter.buildPublicUrl(classification.bucketId, finalObjectPath);

    const mapping: StorageMigratedObjectMapping = {
      firebasePath: normalizedPath,
      legacyUrls: buildLegacyFirebaseUrls(normalizedPath, firebaseBucketName),
      bucketId: classification.bucketId,
      objectPath: finalObjectPath,
      canonicalUri: `supabase://${classification.bucketId}/${finalObjectPath}`,
      publicUrl,
      isPrivate: classification.isPrivate,
      category: classification.category,
      legacyBrand: classification.legacyBrand,
      mime: inspected.mime,
      ext: inspected.ext,
      sizeBytes: inspected.sizeBytes,
      sha256: inspected.sha256,
      width: inspected.width,
      height: inspected.height,
      dimensions: inspected.dimensions,
      hasAlpha: inspected.hasAlpha,
      preservesAlpha: inspected.preservesAlpha,
      uploadAction,
      verifiedPostUpload,
      ownerCustomerUid:
        dbHints.ownerUidByFirebasePath.get(normalizedPath) ??
        record.customMetadata?.ownerUid ??
        null,
      orderId:
        dbHints.orderIdByFirebasePath.get(normalizedPath) ??
        record.customMetadata?.orderId ??
        null,
      fileId:
        dbHints.fileIdByFirebasePath.get(normalizedPath) ??
        record.customMetadata?.fileId ??
        null,
      migratedAt: new Date().toISOString(),
    };

    if (allowDedup && !existingCanonical) {
      canonicalByBucketSha.set(dedupKey, mapping);
    }

    mappings.push(mapping);

    const bStats = bucketStats[classification.bucketId];
    bStats.objectsCount += 1;
    bStats.totalBytes += inspected.sizeBytes;
    if (inspected.mime === "image/png" && inspected.hasAlpha) {
      bStats.pngWithAlphaCount += 1;
      pngWithAlphaPreserved += 1;
    } else if (inspected.mime === "image/webp" && inspected.hasAlpha) {
      bStats.webpWithAlphaCount += 1;
      webpWithAlphaPreserved += 1;
    } else if (inspected.mime === "application/pdf") {
      bStats.pdfCount += 1;
    }

    if (!dryRun) {
      checkpoint.completedPaths[normalizedPath] = {
        bucketId: classification.bucketId,
        objectPath: finalObjectPath,
        sha256: inspected.sha256,
        sizeBytes: inspected.sizeBytes,
        migratedAt: mapping.migratedAt,
      };
      checkpoint.updatedAt = new Date().toISOString();
      writePrivateJsonAtomic(checkpointPath, checkpoint);
    }

    if (
      typeof options.simulateCrashAfterIndex === "number" &&
      idx === options.simulateCrashAfterIndex
    ) {
      if (!dryRun) {
        checkpoint.status = "interrupted";
        checkpoint.updatedAt = new Date().toISOString();
        writePrivateJsonAtomic(checkpointPath, checkpoint);
      }
      throw new StorageMigrationSimulatedCrashError(idx);
    }
  }

  let referenceUpdate: StorageMigrationManifest["referenceUpdate"] = null;
  if (
    options.db &&
    referenceUpdater &&
    (options.updateDatabaseReferences ?? true)
  ) {
    referenceUpdate = await referenceUpdater({
      db: options.db,
      mappings,
      firebaseBucketName,
      dryRun,
      addDivergence: (severity, category, fp, reason, resolution, orig) =>
        addDivergence(severity, category, fp, reason, resolution, orig, null),
    });
  }

  const finishedAt = new Date().toISOString();
  if (!dryRun) {
    checkpoint.status = "completed";
    checkpoint.updatedAt = finishedAt;
    writePrivateJsonAtomic(checkpointPath, checkpoint);
  }

  const totalQuarantined = divergences.filter((d) => d.severity === "quarantined" || d.severity === "error").length;
  const totalWarnings = divergences.filter((d) => d.severity === "warning").length;

  const manifest: StorageMigrationManifest = {
    schemaVersion: 1,
    migrationVersion: STORAGE_MIGRATION_ENGINE_VERSION,
    runId: checkpoint.runId,
    mode: options.mode,
    backupId: backupMeta.backupId,
    backupDir: path.resolve(options.backupDir),
    startedAt,
    finishedAt,
    resumedFromCheckpoint,
    incrementalSinceUtc: options.sinceUtc ?? null,
    dryRun,
    summary: {
      totalMetadataEntriesRead: rawRecords.length,
      filteredOutBySince,
      totalMigratedObjects: mappings.length,
      totalUploaded,
      totalSkippedUnchanged,
      totalDeduplicatedAliases,
      totalQuarantined,
      totalWarnings,
      totalBytesTransferred,
      totalBytesVerified,
      pngWithAlphaPreserved,
      webpWithAlphaPreserved,
      postUploadIntegrityVerified,
    },
    buckets: bucketStats,
    referenceUpdate,
    mappings,
    divergencesCount: divergences.length,
    divergenceReportPath,
    checkpointPath,
    manifestPath,
  };

  writePrivateJsonAtomic(divergenceReportPath, {
    schemaVersion: 1,
    migrationVersion: STORAGE_MIGRATION_ENGINE_VERSION,
    runId: checkpoint.runId,
    backupId: backupMeta.backupId,
    generatedAt: finishedAt,
    totalDivergences: divergences.length,
    quarantinedCount: totalQuarantined,
    warningsCount: totalWarnings,
    items: divergences,
  });

  writePrivateJsonAtomic(manifestPath, manifest);
  return manifest;
}

function createFreshCheckpoint(
  options: StorageMigrationOptions,
  backupId: string,
  startedAt: string
): StorageMigrationCheckpoint {
  return {
    schemaVersion: 1,
    migrationVersion: STORAGE_MIGRATION_ENGINE_VERSION,
    runId: `stmig_${crypto.randomBytes(6).toString("hex")}`,
    backupId,
    mode: options.mode,
    startedAt,
    updatedAt: startedAt,
    sinceUtc: options.sinceUtc ?? null,
    completedPaths: {},
    quarantinedPaths: [],
    status: "running",
  };
}
