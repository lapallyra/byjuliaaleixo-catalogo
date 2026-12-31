import type { StorageBucketId } from "../../apps/api/src/db/rlsCatalog.js";
import type { MigrationDb } from "../migration/types.js";

export const STORAGE_MIGRATION_ENGINE_VERSION = "07b-v1" as const;

export type StorageMigrationMode = "synthetic" | "staging" | "production-dry-run";

export type StorageAssetCategory =
  | "product_catalog"
  | "legacy_brand_catalog"
  | "variation_image"
  | "kit_image"
  | "addon_image"
  | "collection_image"
  | "banner_media"
  | "campaign_media"
  | "commemorative_media"
  | "branding_media"
  | "media_center"
  | "review_media"
  | "institutional_document"
  | "personalization_artwork"
  | "art_approval"
  | "session_upload"
  | "customer_personalization"
  | "payment_receipt"
  | "fiscal_document"
  | "pix_document"
  | "order_document"
  | "b2b_document"
  | "private_backup";

export type StorageDivergenceCategory =
  | "missing_source_file"
  | "checksum_mismatch"
  | "size_mismatch"
  | "invalid_magic_bytes"
  | "disallowed_mime"
  | "file_too_large"
  | "path_validation_error"
  | "upload_readback_mismatch"
  | "duplicate_reference_deduped"
  | "unresolved_db_reference"
  | "classification_fallback_warning";

export type StorageDivergenceSeverity = "warning" | "quarantined" | "error";

export interface BackupStorageMetadataRecord {
  name: string;
  localRelativePath: string;
  sizeBytes: number;
  declaredSizeBytes?: number | null;
  contentType?: string | null;
  md5Hash?: string | null;
  crc32c?: string | null;
  timeCreated?: string | null;
  updated?: string | null;
  customMetadata?: Record<string, string> | null;
  sha256: string;
}

export interface ParsedStorageReference {
  raw: string;
  kind:
    | "firebase_download_url"
    | "gcs_public_url"
    | "gs_uri"
    | "supabase_canonical"
    | "supabase_public_url"
    | "raw_path"
    | "external_url"
    | "empty";
  bucketName: string | null;
  objectPath: string | null;
  supabaseBucketId?: StorageBucketId | null;
}

export interface StorageClassificationResult {
  firebasePath: string;
  bucketId: StorageBucketId;
  objectPath: string;
  isPrivate: boolean;
  category: StorageAssetCategory;
  legacyBrand: string | null;
  sanitizedChanged: boolean;
  fallbackUsed: boolean;
  notes: string[];
}

export interface InspectedStorageObject {
  mime: "image/png" | "image/jpeg" | "image/webp" | "application/pdf";
  ext: "png" | "jpg" | "webp" | "pdf";
  sizeBytes: number;
  sha256: string;
  width: number | null;
  height: number | null;
  dimensions: string | null;
  hasAlpha: boolean;
  preservesAlpha: boolean;
}

export interface StorageMigratedObjectMapping {
  firebasePath: string;
  legacyUrls: string[];
  bucketId: StorageBucketId;
  objectPath: string;
  canonicalUri: string; // supabase://<bucketId>/<objectPath>
  publicUrl: string | null; // null para buckets privados
  isPrivate: boolean;
  category: StorageAssetCategory;
  legacyBrand: string | null;
  mime: InspectedStorageObject["mime"];
  ext: InspectedStorageObject["ext"];
  sizeBytes: number;
  sha256: string;
  width: number | null;
  height: number | null;
  dimensions: string | null;
  hasAlpha: boolean;
  preservesAlpha: boolean;
  uploadAction: "uploaded" | "skipped_unchanged" | "deduplicated_alias" | "dry_run";
  verifiedPostUpload: boolean;
  ownerCustomerUid: string | null;
  orderId: string | null;
  fileId: string | null;
  migratedAt: string;
}

export interface StorageDivergenceRecord {
  id: string;
  severity: StorageDivergenceSeverity;
  category: StorageDivergenceCategory;
  firebasePath: string;
  localRelativePath: string | null;
  reason: string;
  resolution: string;
  detectedAt: string;
  originalMetadata: Record<string, unknown>;
}

export interface StorageMigrationCheckpoint {
  schemaVersion: 1;
  migrationVersion: string;
  runId: string;
  backupId: string;
  mode: StorageMigrationMode;
  startedAt: string;
  updatedAt: string;
  sinceUtc: string | null;
  completedPaths: Record<
    string,
    {
      bucketId: StorageBucketId;
      objectPath: string;
      sha256: string;
      sizeBytes: number;
      migratedAt: string;
    }
  >;
  quarantinedPaths: string[];
  status: "running" | "interrupted" | "completed";
}

export interface StorageReferenceTableUpdate {
  table: string;
  rowsScanned: number;
  rowsUpdated: number;
  referencesUpdated: number;
  privateReferencesProtected: number;
  unresolvedReferences: number;
}

export interface StorageReferenceUpdateSummary {
  totalTablesScanned: number;
  totalRowsUpdated: number;
  totalReferencesUpdated: number;
  totalPrivateReferencesProtected: number;
  totalUnresolvedReferences: number;
  legacyMappingsUpserted: number;
  tables: StorageReferenceTableUpdate[];
}

export interface StorageBucketStats {
  bucketId: StorageBucketId;
  isPrivate: boolean;
  objectsCount: number;
  uploadedCount: number;
  skippedUnchangedCount: number;
  deduplicatedCount: number;
  totalBytes: number;
  pngWithAlphaCount: number;
  webpWithAlphaCount: number;
  pdfCount: number;
}

export interface StorageMigrationManifest {
  schemaVersion: 1;
  migrationVersion: string;
  runId: string;
  mode: StorageMigrationMode;
  backupId: string;
  backupDir: string;
  startedAt: string;
  finishedAt: string;
  resumedFromCheckpoint: boolean;
  incrementalSinceUtc: string | null;
  dryRun: boolean;
  summary: {
    totalMetadataEntriesRead: number;
    filteredOutBySince: number;
    totalMigratedObjects: number;
    totalUploaded: number;
    totalSkippedUnchanged: number;
    totalDeduplicatedAliases: number;
    totalQuarantined: number;
    totalWarnings: number;
    totalBytesTransferred: number;
    totalBytesVerified: number;
    pngWithAlphaPreserved: number;
    webpWithAlphaPreserved: number;
    postUploadIntegrityVerified: number;
  };
  buckets: Record<StorageBucketId, StorageBucketStats>;
  referenceUpdate: StorageReferenceUpdateSummary | null;
  mappings: StorageMigratedObjectMapping[];
  divergencesCount: number;
  divergenceReportPath: string;
  checkpointPath: string;
  manifestPath: string;
}

export interface StorageAdapterHeadResult {
  exists: boolean;
  sizeBytes: number | null;
  sha256: string | null;
  contentType: string | null;
}

export interface StorageDestinationAdapter {
  readonly kind: "local-filesystem" | "supabase-remote";
  readonly basePublicUrl: string;
  ensureBuckets(): Promise<void>;
  headObject(bucketId: StorageBucketId, objectPath: string): Promise<StorageAdapterHeadResult>;
  putObject(params: {
    bucketId: StorageBucketId;
    objectPath: string;
    buffer: Buffer;
    contentType: string;
    sha256: string;
    metadata?: Record<string, string>;
  }): Promise<{ etag?: string | null; sizeBytes: number }>;
  readObjectBytes(bucketId: StorageBucketId, objectPath: string): Promise<Buffer>;
  buildPublicUrl(bucketId: StorageBucketId, objectPath: string): string | null;
}

export interface StorageDbContextHints {
  ownerUidByFirebasePath: Map<string, string>;
  orderIdByFirebasePath: Map<string, string>;
  fileIdByFirebasePath: Map<string, string>;
}

export interface StorageMigrationOptions {
  mode: StorageMigrationMode;
  backupDir: string;
  reportDir: string;
  adapter: StorageDestinationAdapter;
  db?: MigrationDb | null;
  checkpointPath?: string;
  sinceUtc?: string | null;
  resume?: boolean;
  dryRun?: boolean;
  updateDatabaseReferences?: boolean;
  verifyPostUploadBytes?: boolean;
  firebaseBucketName?: string;
  /** Usado apenas em testes automatizados para simular interrupção controlada. */
  simulateCrashAfterIndex?: number | null;
}
