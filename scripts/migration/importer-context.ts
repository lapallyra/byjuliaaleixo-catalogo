import path from "node:path";
import { sql } from "drizzle-orm";
import * as schema from "../../apps/api/src/db/schema.js";
import {
  safeResolveInside,
  shouldIncludeForIncremental,
} from "../backup/serializer.js";
import {
  asNullableString,
  deterministicUuid,
  normalizeCompanyId,
  normalizeUnitCode,
  readAuthUsersNdjson,
  readSerializedNdjson,
  readStorageMetadataNdjson,
  type BackupAuthUserRecord,
  type BackupStorageMetadataRecord,
  type ParsedBackupDoc,
} from "./helpers.js";
import type {
  InconsistencyCategory,
  InconsistencyRecord,
  InconsistencySeverity,
  MigrationDb,
  MigrationSourceKey,
} from "./types.js";

/**
 * Executor Drizzle genérico compatível tanto com NodePgDatabase (pg.Pool / Supabase)
 * quanto com PgliteDatabase (PGlite local), incluindo transações.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyMigrationDb = any;

export interface SourceHandlerResult {
  sourceRead: number;
  filteredOutBySince: number;
  imported: number;
  quarantined: number;
  warnings: number;
  childRowsWritten: Record<string, number>;
  lastProcessedDocId: string | null;
}

export class MigrationRuntimeContext {
  public readonly backupDir: string;
  public readonly sinceUtc: string | null;
  public readonly sinceMs: number | null;
  public readonly dryRun: boolean;
  public readonly inconsistencies: InconsistencyRecord[] = [];

  /** Mapa <firebaseCollection>::<firebaseDocId> -> postgresRecordId (UUID ou PK texto) */
  private readonly mappingCache = new Map<string, string>();
  /** Índices secundários úteis para resolução de referências legadas */
  public readonly authUidToIdentityMapId = new Map<string, string>();
  public readonly emailToIdentityMapId = new Map<string, string>();
  public readonly orderCodeToOrderId = new Map<string, string>();
  public readonly fileIdToPersonalizationFileUuid = new Map<string, string>();
  public readonly storageByPath = new Map<string, BackupStorageMetadataRecord>();
  public readonly storageByFileName = new Map<string, BackupStorageMetadataRecord>();
  public readonly productCategoryNameToId = new Map<string, string>();
  public readonly productSubcategoryNameToId = new Map<string, string>();
  public readonly insumoCategoryNameToId = new Map<string, string>();
  public readonly insumoSubcategoryNameToId = new Map<string, string>();
  public readonly pjCnpjDeptClaimed = new Map<string, string>();

  public totalLegacyMappingsUpserted = 0;
  public storageMetadataReferenced = 0;

  constructor(options: { backupDir: string; sinceUtc?: string | null; dryRun?: boolean }) {
    this.backupDir = path.resolve(options.backupDir);
    this.sinceUtc = options.sinceUtc ?? null;
    this.sinceMs = this.sinceUtc ? Date.parse(this.sinceUtc) : null;
    this.dryRun = Boolean(options.dryRun);
  }

  private mappingKey(collection: string, docId: string): string {
    return `${collection}::${docId}`;
  }

  /**
   * Pré-carrega os mapeamentos já existentes no PostgreSQL para suportar
   * retomada (--resume), reexecução idempotente e importação incremental (--since).
   */
  async preloadFromDatabase(db: MigrationDb): Promise<void> {
    const exec: AnyMigrationDb = db;
    const rows: Array<{
      firebaseCollection: string;
      firebaseDocId: string;
      postgresTable: string;
      postgresRecordId: string;
    }> = await exec
      .select({
        firebaseCollection: schema.legacyFirebaseMappings.firebaseCollection,
        firebaseDocId: schema.legacyFirebaseMappings.firebaseDocId,
        postgresTable: schema.legacyFirebaseMappings.postgresTable,
        postgresRecordId: schema.legacyFirebaseMappings.postgresRecordId,
      })
      .from(schema.legacyFirebaseMappings);

    for (const row of rows) {
      this.mappingCache.set(
        this.mappingKey(row.firebaseCollection, row.firebaseDocId),
        row.postgresRecordId
      );
    }

    const identities: Array<{ id: string; firebaseUid: string; sourceEmail: string }> = await exec
      .select({
        id: schema.legacyIdentityMap.id,
        firebaseUid: schema.legacyIdentityMap.firebaseUid,
        sourceEmail: schema.legacyIdentityMap.sourceEmail,
      })
      .from(schema.legacyIdentityMap);

    for (const ident of identities) {
      this.authUidToIdentityMapId.set(ident.firebaseUid, ident.id);
      this.emailToIdentityMapId.set(ident.sourceEmail.toLowerCase(), ident.id);
    }

    const existingOrders: Array<{ id: string; orderCode: string }> = await exec
      .select({ id: schema.orders.id, orderCode: schema.orders.orderCode })
      .from(schema.orders);
    for (const o of existingOrders) {
      this.orderCodeToOrderId.set(o.orderCode, o.id);
    }

    const existingPFiles: Array<{ id: string; fileId: string }> = await exec
      .select({ id: schema.personalizationFiles.id, fileId: schema.personalizationFiles.fileId })
      .from(schema.personalizationFiles);
    for (const pf of existingPFiles) {
      this.fileIdToPersonalizationFileUuid.set(pf.fileId, pf.id);
    }

    const existingPjCustomers: Array<{
      id: string;
      cpfCnpj: string | null;
      departmentKey: string | null;
      personType: string;
    }> = await exec
      .select({
        id: schema.customers.id,
        cpfCnpj: schema.customers.cpfCnpj,
        departmentKey: schema.customers.departmentKey,
        personType: schema.customers.personType,
      })
      .from(schema.customers);
    for (const c of existingPjCustomers) {
      if (c.personType === "PJ" && c.cpfCnpj && c.departmentKey) {
        this.pjCnpjDeptClaimed.set(`${c.cpfCnpj}::${c.departmentKey}`, c.id);
      }
    }
  }

  getMappedId(collection: string, docId: string | null | undefined): string | null {
    if (!docId) return null;
    return this.mappingCache.get(this.mappingKey(collection, docId)) ?? null;
  }

  resolveInsumoOrComponentId(legacyId: string | null | undefined): string | null {
    if (!legacyId) return null;
    return (
      this.getMappedId("insumos", legacyId) ??
      this.getMappedId("componentes", legacyId) ??
      null
    );
  }

  resolveCampaignId(legacyId: string | null | undefined): string | null {
    if (!legacyId) return null;
    return (
      this.getMappedId("campaigns", legacyId) ??
      this.getMappedId("product_campaigns", legacyId) ??
      null
    );
  }

  resolveOrderId(legacyOrderId: string | null | undefined, orderCode?: string | null): string | null {
    if (legacyOrderId) {
      const byId = this.getMappedId("orders", legacyOrderId);
      if (byId) return byId;
    }
    if (orderCode) {
      return this.orderCodeToOrderId.get(orderCode) ?? null;
    }
    return null;
  }

  async registerMapping(
    tx: AnyMigrationDb,
    params: {
      firebaseCollection: string;
      firebaseDocId: string;
      postgresTable: string;
      postgresRecordId: string;
      companyId?: string | null;
      legacyCode?: string | null;
      metadata?: Record<string, unknown>;
    }
  ): Promise<void> {
    this.mappingCache.set(
      this.mappingKey(params.firebaseCollection, params.firebaseDocId),
      params.postgresRecordId
    );
    if (this.dryRun) return;

    await tx
      .insert(schema.legacyFirebaseMappings)
      .values({
        id: deterministicUuid(
          "legacy_firebase_mappings",
          `${params.firebaseCollection}:${params.firebaseDocId}`
        ),
        firebaseCollection: params.firebaseCollection,
        firebaseDocId: params.firebaseDocId,
        postgresTable: params.postgresTable,
        postgresRecordId: params.postgresRecordId,
        companyId: params.companyId ?? null,
        legacyCode: params.legacyCode ?? null,
        metadata: params.metadata ?? null,
      })
      .onConflictDoUpdate({
        target: [
          schema.legacyFirebaseMappings.firebaseCollection,
          schema.legacyFirebaseMappings.firebaseDocId,
        ],
        set: {
          postgresTable: params.postgresTable,
          postgresRecordId: params.postgresRecordId,
          companyId: params.companyId ?? null,
          legacyCode: params.legacyCode ?? null,
          metadata: params.metadata ?? null,
          migratedAt: sql`NOW()`,
        },
      });
    this.totalLegacyMappingsUpserted += 1;
  }

  recordInconsistency(params: {
    severity: InconsistencySeverity;
    category: InconsistencyCategory;
    collection: string;
    firebaseDocId: string;
    firebasePath: string;
    reason: string;
    resolution: string;
    originalDocument: Record<string, unknown>;
  }): InconsistencyRecord {
    const rec: InconsistencyRecord = {
      id: deterministicUuid(
        "inconsistency",
        `${params.collection}:${params.firebaseDocId}:${params.category}:${params.reason}`
      ),
      severity: params.severity,
      category: params.category,
      collection: params.collection,
      firebaseDocId: params.firebaseDocId,
      firebasePath: params.firebasePath,
      reason: params.reason,
      resolution: params.resolution,
      detectedAt: new Date().toISOString(),
      originalDocument: params.originalDocument,
    };
    this.inconsistencies.push(rec);
    return rec;
  }

  ensureCompanyId(
    rawCompanyId: unknown,
    context: { collection: string; docId: string; path: string; original: Record<string, unknown> }
  ): { companyId: string; warned: boolean } {
    const res = normalizeCompanyId(rawCompanyId);
    if (res.normalizedFromUnexpected) {
      this.recordInconsistency({
        severity: "warning",
        category: "unexpected_company_id",
        collection: context.collection,
        firebaseDocId: context.docId,
        firebasePath: context.path,
        reason: `companyId legado desconhecido ("${res.originalRaw}") não consta em companies.`,
        resolution: `Normalizado para company_id="${res.companyId}" mantendo o valor original preservado no relatório.`,
        originalDocument: context.original,
      });
      return { companyId: res.companyId, warned: true };
    }
    return { companyId: res.companyId, warned: false };
  }

  ensureUnitCode(
    rawUnit: unknown,
    fallback: string,
    context: { collection: string; docId: string; path: string; original: Record<string, unknown> }
  ): { unitCode: string; warned: boolean } {
    const res = normalizeUnitCode(rawUnit, fallback);
    if (res.normalizedFromUnknown) {
      this.recordInconsistency({
        severity: "warning",
        category: "schema_normalization",
        collection: context.collection,
        firebaseDocId: context.docId,
        firebasePath: context.path,
        reason: `Unidade de medida legada não padronizada ("${res.originalRaw}").`,
        resolution: `Normalizada para "${res.unitCode}" respeitando FK de measurement_units.`,
        originalDocument: context.original,
      });
      return { unitCode: res.unitCode, warned: true };
    }
    return { unitCode: res.unitCode, warned: false };
  }

  readRootCollectionDocs(collectionName: string): {
    docs: ParsedBackupDoc[];
    totalRead: number;
    filteredOutBySince: number;
  } {
    const filePath = safeResolveInside(this.backupDir, path.join("firestore", `${collectionName}.ndjson`));
    const allDocs = readSerializedNdjson(filePath);
    if (this.sinceMs === null) {
      return { docs: allDocs, totalRead: allDocs.length, filteredOutBySince: 0 };
    }
    const eligible = allDocs.filter((doc) => shouldIncludeForIncremental(doc.record, this.sinceMs));
    return {
      docs: eligible,
      totalRead: allDocs.length,
      filteredOutBySince: allDocs.length - eligible.length,
    };
  }

  readSubcollectionDocs(parentCollection: string, subcollectionName: string): {
    docs: ParsedBackupDoc[];
    totalRead: number;
    filteredOutBySince: number;
  } {
    const filePath = safeResolveInside(
      this.backupDir,
      path.join("firestore_subcollections", `${parentCollection}__${subcollectionName}.ndjson`)
    );
    const allDocs = readSerializedNdjson(filePath);
    if (this.sinceMs === null) {
      return { docs: allDocs, totalRead: allDocs.length, filteredOutBySince: 0 };
    }
    const eligible = allDocs.filter((doc) => shouldIncludeForIncremental(doc.record, this.sinceMs));
    return {
      docs: eligible,
      totalRead: allDocs.length,
      filteredOutBySince: allDocs.length - eligible.length,
    };
  }

  readAuthUsers(): BackupAuthUserRecord[] {
    const filePath = safeResolveInside(this.backupDir, path.join("auth", "users.ndjson"));
    return readAuthUsersNdjson(filePath);
  }

  readStorageMetadata(): BackupStorageMetadataRecord[] {
    const filePath = safeResolveInside(this.backupDir, path.join("storage", "metadata.ndjson"));
    return readStorageMetadataNdjson(filePath);
  }

  findStorageMatch(storagePath?: string | null, urlOrName?: string | null): BackupStorageMetadataRecord | null {
    if (storagePath) {
      const clean = storagePath.replace(/^\/+/, "");
      const direct = this.storageByPath.get(clean);
      if (direct) return direct;
    }
    if (urlOrName) {
      const trimmed = urlOrName.trim();
      const direct = this.storageByPath.get(trimmed.replace(/^\/+/, ""));
      if (direct) return direct;
      const base = path.posix.basename(trimmed.split("?")[0]);
      if (base) {
        const byBase = this.storageByFileName.get(base);
        if (byBase) return byBase;
      }
    }
    return null;
  }

  extractRawText(val: unknown): string | null {
    return asNullableString(val);
  }
}

export function createEmptyResult(): SourceHandlerResult {
  return {
    sourceRead: 0,
    filteredOutBySince: 0,
    imported: 0,
    quarantined: 0,
    warnings: 0,
    childRowsWritten: {},
    lastProcessedDocId: null,
  };
}

export function addChildCount(result: SourceHandlerResult, table: string, delta = 1): void {
  result.childRowsWritten[table] = (result.childRowsWritten[table] ?? 0) + delta;
}

export function isSourceKey(value: string): value is MigrationSourceKey {
  return typeof value === "string" && value.length > 0;
}
