import { eq, sql } from "drizzle-orm";
import {
  SUPABASE_STORAGE_BUCKETS,
  type StorageBucketId,
} from "../../apps/api/src/db/rlsCatalog.js";
import * as schema from "../../apps/api/src/db/schema.js";
import { LEGACY_STORAGE_MAPPING_COLLECTION } from "../../apps/api/src/services/storageMigrationCompatService.js";
import type { MigrationDb } from "../migration/types.js";
import {
  normalizeRawFirebasePath,
  parseFirebaseStorageUrl,
} from "./classifier.js";
import type {
  StorageDivergenceCategory,
  StorageDivergenceSeverity,
  StorageMigratedObjectMapping,
  StorageReferenceTableUpdate,
  StorageReferenceUpdateSummary,
} from "./types.js";

interface MappingIndexEntry {
  firebasePath: string;
  bucketId: StorageBucketId;
  objectPath: string;
  canonicalUri: string;
  publicUrl: string | null;
  isPrivate: boolean;
  mime: string;
  ext: string;
  sizeBytes: number;
  sha256: string;
  dimensions: string | null;
  hasAlpha: boolean;
  preservesAlpha: boolean;
}

class StorageMappingLookupIndex {
  private readonly byFirebasePath = new Map<string, MappingIndexEntry>();
  private readonly byBaseName = new Map<string, MappingIndexEntry[]>();
  private readonly byCanonicalUri = new Map<string, MappingIndexEntry>();

  public add(entry: MappingIndexEntry): void {
    const clean = normalizeRawFirebasePath(entry.firebasePath);
    this.byFirebasePath.set(clean, entry);
    this.byCanonicalUri.set(entry.canonicalUri, entry);

    const base = clean.split("/").pop()?.toLowerCase();
    if (base) {
      const list = this.byBaseName.get(base) || [];
      if (!list.some((item) => item.firebasePath === clean)) {
        list.push(entry);
        this.byBaseName.set(base, list);
      }
    }
  }

  public resolveRawRef(rawValue: string | null | undefined): {
    status: "matched" | "already_migrated" | "unresolved_firebase" | "ignore";
    entry?: MappingIndexEntry;
    parsedPath?: string;
  } {
    const parsed = parseFirebaseStorageUrl(rawValue);
    if (parsed.kind === "empty" || parsed.kind === "external_url") {
      return { status: "ignore" };
    }

    if (parsed.kind === "supabase_canonical" || parsed.kind === "supabase_public_url") {
      const canonical =
        parsed.supabaseBucketId && parsed.objectPath
          ? `supabase://${parsed.supabaseBucketId}/${parsed.objectPath}`
          : null;
      const existing = canonical ? this.byCanonicalUri.get(canonical) : undefined;
      return { status: "already_migrated", entry: existing };
    }

    if (parsed.objectPath) {
      const clean = normalizeRawFirebasePath(parsed.objectPath);
      const exact = this.byFirebasePath.get(clean);
      if (exact) {
        return { status: "matched", entry: exact, parsedPath: clean };
      }

      // Fallback seguro: busca pelo nome do arquivo somente se for único sem ambiguidade
      const base = clean.split("/").pop()?.toLowerCase();
      if (base) {
        const candidates = this.byBaseName.get(base);
        if (candidates && candidates.length === 1) {
          return { status: "matched", entry: candidates[0], parsedPath: clean };
        }
      }

      if (
        parsed.kind === "firebase_download_url" ||
        parsed.kind === "gcs_public_url" ||
        parsed.kind === "gs_uri"
      ) {
        return { status: "unresolved_firebase", parsedPath: clean };
      }
    }

    return { status: "ignore" };
  }
}

function getSafeDbUrlForEntry(entry: MappingIndexEntry): string {
  // Regra crítica de segurança: arquivos privados NUNCA recebem URL pública no banco!
  return entry.isPrivate ? entry.canonicalUri : entry.publicUrl || entry.canonicalUri;
}

function rewriteJsonDeep(
  value: unknown,
  index: StorageMappingLookupIndex,
  stats: { updated: number; privateProtected: number; unresolved: number },
  onUnresolved: (raw: string) => void
): { value: unknown; changed: boolean } {
  if (typeof value === "string") {
    const res = index.resolveRawRef(value);
    if (res.status === "matched" && res.entry) {
      const target = getSafeDbUrlForEntry(res.entry);
      if (target !== value) {
        stats.updated += 1;
        if (res.entry.isPrivate) stats.privateProtected += 1;
        return { value: target, changed: true };
      }
      return { value, changed: false };
    }
    if (res.status === "unresolved_firebase") {
      stats.unresolved += 1;
      onUnresolved(value);
    }
    return { value, changed: false };
  }

  if (Array.isArray(value)) {
    let changed = false;
    const mapped = value.map((item) => {
      const r = rewriteJsonDeep(item, index, stats, onUnresolved);
      if (r.changed) changed = true;
      return r.value;
    });
    return { value: changed ? mapped : value, changed };
  }

  if (value && typeof value === "object") {
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const r = rewriteJsonDeep(v, index, stats, onUnresolved);
      if (r.changed) changed = true;
      out[k] = r.value;
    }
    return { value: changed ? out : value, changed };
  }

  return { value, changed: false };
}

/**
 * Registra todos os objetos migrados em `legacy_firebase_mappings` (`storage/objects`)
 * e atualiza transacionalmente as referências nas tabelas PostgreSQL do ambiente
 * experimental/staging, preservando integridade referencial (FKs) e proteção de buckets privados.
 */
export async function updatePostgresStorageReferences(params: {
  db: MigrationDb;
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
}): Promise<StorageReferenceUpdateSummary> {
  const { db, mappings, dryRun, addDivergence } = params;

  const index = new StorageMappingLookupIndex();
  for (const m of mappings) {
    index.add({
      firebasePath: m.firebasePath,
      bucketId: m.bucketId,
      objectPath: m.objectPath,
      canonicalUri: m.canonicalUri,
      publicUrl: m.publicUrl,
      isPrivate: m.isPrivate,
      mime: m.mime,
      ext: m.ext,
      sizeBytes: m.sizeBytes,
      sha256: m.sha256,
      dimensions: m.dimensions,
      hasAlpha: m.hasAlpha,
      preservesAlpha: m.preservesAlpha,
    });
  }

  const tablesSummary: StorageReferenceTableUpdate[] = [];
  let legacyMappingsUpserted = 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (db as any).transaction(async (tx: any) => {
    await tx.execute(sql`SET LOCAL TIME ZONE 'America/Sao_Paulo'`);
    await tx.execute(sql`SET LOCAL app.backend_service = 'true'`);

    // 1. Carrega mapeamentos storage/objects já persistidos (para suportar rodadas incrementais --since)
    const existingRows = (await tx
      .select()
      .from(schema.legacyFirebaseMappings)
      .where(
        eq(
          schema.legacyFirebaseMappings.firebaseCollection,
          LEGACY_STORAGE_MAPPING_COLLECTION
        )
      )) as Array<typeof schema.legacyFirebaseMappings.$inferSelect>;

    for (const row of existingRows) {
      const meta = (row.metadata || {}) as Record<string, unknown>;
      const bId = String(meta.bucketId || "") as StorageBucketId;
      const oPath = String(meta.objectPath || "");
      if (bId in SUPABASE_STORAGE_BUCKETS && oPath) {
        const spec = SUPABASE_STORAGE_BUCKETS[bId];
        index.add({
          firebasePath: row.firebaseDocId,
          bucketId: bId,
          objectPath: oPath,
          canonicalUri: `supabase://${bId}/${oPath}`,
          publicUrl:
            spec.publicRead && typeof meta.publicUrl === "string"
              ? meta.publicUrl
              : null,
          isPrivate: !spec.publicRead,
          mime: typeof meta.mime === "string" ? meta.mime : "image/png",
          ext: typeof meta.ext === "string" ? meta.ext : "png",
          sizeBytes: typeof meta.sizeBytes === "number" ? meta.sizeBytes : 0,
          sha256: typeof meta.sha256 === "string" ? meta.sha256 : "",
          dimensions: typeof meta.dimensions === "string" ? meta.dimensions : null,
          hasAlpha: Boolean(meta.hasAlpha),
          preservesAlpha: meta.preservesAlpha !== false,
        });
      }
    }

    // 2. Upsert rastreável de cada objeto migrado em `legacy_firebase_mappings`
    if (!dryRun) {
      for (const m of mappings) {
        await tx
          .insert(schema.legacyFirebaseMappings)
          .values({
            firebaseCollection: LEGACY_STORAGE_MAPPING_COLLECTION,
            firebaseDocId: m.firebasePath,
            postgresTable: "supabase_storage",
            postgresRecordId: `${m.bucketId}/${m.objectPath}`,
            companyId: "madrinha",
            legacyCode: m.fileId ?? m.legacyBrand ?? null,
            metadata: {
              bucketId: m.bucketId,
              objectPath: m.objectPath,
              canonicalUri: m.canonicalUri,
              publicUrl: m.publicUrl,
              isPrivate: m.isPrivate,
              category: m.category,
              legacyBrand: m.legacyBrand,
              mime: m.mime,
              ext: m.ext,
              sizeBytes: m.sizeBytes,
              sha256: m.sha256,
              width: m.width,
              height: m.height,
              dimensions: m.dimensions,
              hasAlpha: m.hasAlpha,
              preservesAlpha: m.preservesAlpha,
              legacyUrls: m.legacyUrls,
              ownerCustomerUid: m.ownerCustomerUid,
              orderId: m.orderId,
              fileId: m.fileId,
              uploadAction: m.uploadAction,
              verifiedPostUpload: m.verifiedPostUpload,
            },
            migratedAt: new Date(m.migratedAt),
          })
          .onConflictDoUpdate({
            target: [
              schema.legacyFirebaseMappings.firebaseCollection,
              schema.legacyFirebaseMappings.firebaseDocId,
            ],
            set: {
              postgresRecordId: `${m.bucketId}/${m.objectPath}`,
              legacyCode: m.fileId ?? m.legacyBrand ?? null,
              metadata: {
                bucketId: m.bucketId,
                objectPath: m.objectPath,
                canonicalUri: m.canonicalUri,
                publicUrl: m.publicUrl,
                isPrivate: m.isPrivate,
                category: m.category,
                legacyBrand: m.legacyBrand,
                mime: m.mime,
                ext: m.ext,
                sizeBytes: m.sizeBytes,
                sha256: m.sha256,
                width: m.width,
                height: m.height,
                dimensions: m.dimensions,
                hasAlpha: m.hasAlpha,
                preservesAlpha: m.preservesAlpha,
                legacyUrls: m.legacyUrls,
                ownerCustomerUid: m.ownerCustomerUid,
                orderId: m.orderId,
                fileId: m.fileId,
                uploadAction: m.uploadAction,
                verifiedPostUpload: m.verifiedPostUpload,
              },
              migratedAt: new Date(m.migratedAt),
            },
          });
        legacyMappingsUpserted += 1;
      }
    }

    const recordUnresolved = (table: string, rowId: string, col: string, rawRef: string) => {
      addDivergence(
        "warning",
        "unresolved_db_reference",
        rawRef,
        `Referência Firebase Storage não encontrada no conjunto migrado (${table}.${col}, id=${rowId}).`,
        "Referência original preservada no banco para conferência manual.",
        { table, rowId, column: col, rawRef }
      );
    };

    const resolveField = (
      table: string,
      rowId: string,
      col: string,
      currentValue: string | null | undefined,
      tStats: StorageReferenceTableUpdate
    ): { next: string | null | undefined; changed: boolean } => {
      if (!currentValue) return { next: currentValue, changed: false };
      const res = index.resolveRawRef(currentValue);
      if (res.status === "matched" && res.entry) {
        const nextUrl = getSafeDbUrlForEntry(res.entry);
        if (nextUrl !== currentValue) {
          tStats.referencesUpdated += 1;
          if (res.entry.isPrivate) tStats.privateReferencesProtected += 1;
          return { next: nextUrl, changed: true };
        }
        return { next: currentValue, changed: false };
      }
      if (res.status === "unresolved_firebase") {
        tStats.unresolvedReferences += 1;
        recordUnresolved(table, rowId, col, currentValue);
      }
      return { next: currentValue, changed: false };
    };

    // 3. media_files
    {
      const rows = (await tx.select().from(schema.mediaFiles)) as Array<
        typeof schema.mediaFiles.$inferSelect
      >;
      const tStats: StorageReferenceTableUpdate = {
        table: "media_files",
        rowsScanned: rows.length,
        rowsUpdated: 0,
        referencesUpdated: 0,
        privateReferencesProtected: 0,
        unresolvedReferences: 0,
      };
      for (const row of rows) {
        const byPath = row.storagePath ? index.resolveRawRef(row.storagePath) : { status: "ignore" as const };
        const byUrl = index.resolveRawRef(row.url);
        const match =
          byPath.status === "matched"
            ? byPath
            : byUrl.status === "matched"
              ? byUrl
              : byPath.status === "unresolved_firebase"
                ? byPath
                : byUrl;

        if (match.status === "matched" && match.entry) {
          const nextUrl = getSafeDbUrlForEntry(match.entry);
          const changed =
            row.storageBucket !== match.entry.bucketId ||
            row.storagePath !== match.entry.objectPath ||
            row.url !== nextUrl ||
            row.sizeBytes !== match.entry.sizeBytes ||
            row.preservesAlpha !== match.entry.preservesAlpha ||
            (match.entry.dimensions && row.dimensions !== match.entry.dimensions);

          if (changed) {
            tStats.rowsUpdated += 1;
            tStats.referencesUpdated += 1;
            if (match.entry.isPrivate) tStats.privateReferencesProtected += 1;
            if (!dryRun) {
              await tx
                .update(schema.mediaFiles)
                .set({
                  storageBucket: match.entry.bucketId,
                  storagePath: match.entry.objectPath,
                  url: nextUrl,
                  format: match.entry.mime,
                  sizeBytes: match.entry.sizeBytes,
                  dimensions: match.entry.dimensions ?? row.dimensions,
                  preservesAlpha: match.entry.preservesAlpha,
                  updatedAt: new Date(),
                })
                .where(eq(schema.mediaFiles.id, row.id));
            }
          }
        } else if (match.status === "unresolved_firebase") {
          tStats.unresolvedReferences += 1;
          recordUnresolved("media_files", row.id, "url/storage_path", row.storagePath || row.url);
        }
      }
      tablesSummary.push(tStats);
    }

    // 4. personalization_files (mantendo id e file_id intactos para preservar todas as FKs!)
    const updatedPfById = new Map<string, MappingIndexEntry>();
    {
      const rows = (await tx.select().from(schema.personalizationFiles)) as Array<
        typeof schema.personalizationFiles.$inferSelect
      >;
      const tStats: StorageReferenceTableUpdate = {
        table: "personalization_files",
        rowsScanned: rows.length,
        rowsUpdated: 0,
        referencesUpdated: 0,
        privateReferencesProtected: 0,
        unresolvedReferences: 0,
      };
      for (const row of rows) {
        const res = index.resolveRawRef(row.storagePath);
        if (res.status === "matched" && res.entry) {
          updatedPfById.set(row.id, res.entry);
          const changed =
            row.storageBucket !== res.entry.bucketId ||
            row.storagePath !== res.entry.objectPath ||
            row.contentType !== res.entry.mime ||
            row.ext !== res.entry.ext ||
            row.sizeBytes !== res.entry.sizeBytes ||
            row.preservesAlpha !== res.entry.preservesAlpha;
          if (changed) {
            tStats.rowsUpdated += 1;
            tStats.referencesUpdated += 1;
            if (res.entry.isPrivate) tStats.privateReferencesProtected += 1;
            if (!dryRun) {
              await tx
                .update(schema.personalizationFiles)
                .set({
                  storageBucket: res.entry.bucketId,
                  storagePath: res.entry.objectPath,
                  contentType: res.entry.mime,
                  ext: res.entry.ext,
                  sizeBytes: res.entry.sizeBytes,
                  preservesAlpha: res.entry.preservesAlpha,
                  updatedAt: new Date(),
                })
                .where(eq(schema.personalizationFiles.id, row.id));
            }
          }
        } else if (res.status === "already_migrated" && res.entry) {
          updatedPfById.set(row.id, res.entry);
        } else if (res.status === "unresolved_firebase") {
          tStats.unresolvedReferences += 1;
          recordUnresolved("personalization_files", row.id, "storage_path", row.storagePath);
        }
      }
      tablesSummary.push(tStats);
    }

    // 5. order_item_personalizations (preserva file_id FK e protege file_url_snapshot com canonicalUri privado)
    {
      const rows = (await tx.select().from(schema.orderItemPersonalizations)) as Array<
        typeof schema.orderItemPersonalizations.$inferSelect
      >;
      const tStats: StorageReferenceTableUpdate = {
        table: "order_item_personalizations",
        rowsScanned: rows.length,
        rowsUpdated: 0,
        referencesUpdated: 0,
        privateReferencesProtected: 0,
        unresolvedReferences: 0,
      };
      for (const row of rows) {
        let nextSnapshot: string | null = row.fileUrlSnapshot;
        let changed = false;

        if (row.fileId && updatedPfById.has(row.fileId)) {
          const entry = updatedPfById.get(row.fileId)!;
          const safeUri = getSafeDbUrlForEntry(entry);
          if (safeUri !== row.fileUrlSnapshot) {
            nextSnapshot = safeUri;
            changed = true;
            tStats.referencesUpdated += 1;
            if (entry.isPrivate) tStats.privateReferencesProtected += 1;
          }
        } else if (row.fileUrlSnapshot) {
          const r = resolveField(
            "order_item_personalizations",
            row.id,
            "file_url_snapshot",
            row.fileUrlSnapshot,
            tStats
          );
          if (r.changed && typeof r.next === "string") {
            nextSnapshot = r.next;
            changed = true;
          }
        }

        if (changed) {
          tStats.rowsUpdated += 1;
          if (!dryRun) {
            await tx
              .update(schema.orderItemPersonalizations)
              .set({
                fileUrlSnapshot: nextSnapshot,
                updatedAt: new Date(),
              })
              .where(eq(schema.orderItemPersonalizations.id, row.id));
          }
        }
      }
      tablesSummary.push(tStats);
    }

    // 6. products (main_image, hover_image, gallery_images[])
    {
      const rows = (await tx.select().from(schema.products)) as Array<
        typeof schema.products.$inferSelect
      >;
      const tStats: StorageReferenceTableUpdate = {
        table: "products",
        rowsScanned: rows.length,
        rowsUpdated: 0,
        referencesUpdated: 0,
        privateReferencesProtected: 0,
        unresolvedReferences: 0,
      };
      for (const row of rows) {
        const mainRes = resolveField("products", row.id, "main_image", row.mainImage, tStats);
        const hoverRes = resolveField("products", row.id, "hover_image", row.hoverImage, tStats);

        let galleryChanged = false;
        const nextGallery = (Array.isArray(row.galleryImages) ? row.galleryImages : []).map(
          (img, idx) => {
            const r = resolveField(
              "products",
              row.id,
              `gallery_images[${idx}]`,
              img,
              tStats
            );
            if (r.changed && typeof r.next === "string") {
              galleryChanged = true;
              return r.next;
            }
            return img;
          }
        );

        if (mainRes.changed || hoverRes.changed || galleryChanged) {
          tStats.rowsUpdated += 1;
          if (!dryRun) {
            await tx
              .update(schema.products)
              .set({
                mainImage: typeof mainRes.next === "string" ? mainRes.next : row.mainImage,
                hoverImage: hoverRes.next ?? null,
                galleryImages: nextGallery,
                updatedAt: new Date(),
              })
              .where(eq(schema.products.id, row.id));
          }
        }
      }
      tablesSummary.push(tStats);
    }

    // 7. product_variation_options
    {
      const rows = (await tx.select().from(schema.productVariationOptions)) as Array<
        typeof schema.productVariationOptions.$inferSelect
      >;
      const tStats: StorageReferenceTableUpdate = {
        table: "product_variation_options",
        rowsScanned: rows.length,
        rowsUpdated: 0,
        referencesUpdated: 0,
        privateReferencesProtected: 0,
        unresolvedReferences: 0,
      };
      for (const row of rows) {
        const r = resolveField(
          "product_variation_options",
          row.id,
          "image_url",
          row.imageUrl,
          tStats
        );
        if (r.changed) {
          tStats.rowsUpdated += 1;
          if (!dryRun) {
            await tx
              .update(schema.productVariationOptions)
              .set({ imageUrl: r.next ?? null })
              .where(eq(schema.productVariationOptions.id, row.id));
          }
        }
      }
      tablesSummary.push(tStats);
    }

    // 8. addons
    {
      const rows = (await tx.select().from(schema.addons)) as Array<
        typeof schema.addons.$inferSelect
      >;
      const tStats: StorageReferenceTableUpdate = {
        table: "addons",
        rowsScanned: rows.length,
        rowsUpdated: 0,
        referencesUpdated: 0,
        privateReferencesProtected: 0,
        unresolvedReferences: 0,
      };
      for (const row of rows) {
        const r = resolveField("addons", row.id, "image_url", row.imageUrl, tStats);
        if (r.changed && typeof r.next === "string") {
          tStats.rowsUpdated += 1;
          if (!dryRun) {
            await tx
              .update(schema.addons)
              .set({ imageUrl: r.next, updatedAt: new Date() })
              .where(eq(schema.addons.id, row.id));
          }
        }
      }
      tablesSummary.push(tStats);
    }

    // 9. product_collections
    {
      const rows = (await tx.select().from(schema.productCollections)) as Array<
        typeof schema.productCollections.$inferSelect
      >;
      const tStats: StorageReferenceTableUpdate = {
        table: "product_collections",
        rowsScanned: rows.length,
        rowsUpdated: 0,
        referencesUpdated: 0,
        privateReferencesProtected: 0,
        unresolvedReferences: 0,
      };
      for (const row of rows) {
        const c = resolveField(
          "product_collections",
          row.id,
          "cover_image",
          row.coverImage,
          tStats
        );
        const b = resolveField(
          "product_collections",
          row.id,
          "banner_image",
          row.bannerImage,
          tStats
        );
        if (c.changed || b.changed) {
          tStats.rowsUpdated += 1;
          if (!dryRun) {
            await tx
              .update(schema.productCollections)
              .set({
                coverImage: c.next ?? null,
                bannerImage: b.next ?? null,
                updatedAt: new Date(),
              })
              .where(eq(schema.productCollections.id, row.id));
          }
        }
      }
      tablesSummary.push(tStats);
    }

    // 10. campaigns
    {
      const rows = (await tx.select().from(schema.campaigns)) as Array<
        typeof schema.campaigns.$inferSelect
      >;
      const tStats: StorageReferenceTableUpdate = {
        table: "campaigns",
        rowsScanned: rows.length,
        rowsUpdated: 0,
        referencesUpdated: 0,
        privateReferencesProtected: 0,
        unresolvedReferences: 0,
      };
      for (const row of rows) {
        const img = resolveField("campaigns", row.id, "image_url", row.imageUrl, tStats);
        const mob = resolveField(
          "campaigns",
          row.id,
          "mobile_image_url",
          row.mobileImageUrl,
          tStats
        );
        if (img.changed || mob.changed) {
          tStats.rowsUpdated += 1;
          if (!dryRun) {
            await tx
              .update(schema.campaigns)
              .set({
                imageUrl: img.next ?? null,
                mobileImageUrl: mob.next ?? null,
                updatedAt: new Date(),
              })
              .where(eq(schema.campaigns.id, row.id));
          }
        }
      }
      tablesSummary.push(tStats);
    }

    // 11. promotional_campaigns
    {
      const rows = (await tx.select().from(schema.promotionalCampaigns)) as Array<
        typeof schema.promotionalCampaigns.$inferSelect
      >;
      const tStats: StorageReferenceTableUpdate = {
        table: "promotional_campaigns",
        rowsScanned: rows.length,
        rowsUpdated: 0,
        referencesUpdated: 0,
        privateReferencesProtected: 0,
        unresolvedReferences: 0,
      };
      for (const row of rows) {
        const b1 = resolveField(
          "promotional_campaigns",
          row.id,
          "banner_url",
          row.bannerUrl,
          tStats
        );
        const b2 = resolveField(
          "promotional_campaigns",
          row.id,
          "banner_mobile_url",
          row.bannerMobileUrl,
          tStats
        );
        if (b1.changed || b2.changed) {
          tStats.rowsUpdated += 1;
          if (!dryRun) {
            await tx
              .update(schema.promotionalCampaigns)
              .set({
                bannerUrl: b1.next ?? null,
                bannerMobileUrl: b2.next ?? null,
                updatedAt: new Date(),
              })
              .where(eq(schema.promotionalCampaigns.id, row.id));
          }
        }
      }
      tablesSummary.push(tStats);
    }

    // 12. commemorative_dates
    {
      const rows = (await tx.select().from(schema.commemorativeDates)) as Array<
        typeof schema.commemorativeDates.$inferSelect
      >;
      const tStats: StorageReferenceTableUpdate = {
        table: "commemorative_dates",
        rowsScanned: rows.length,
        rowsUpdated: 0,
        referencesUpdated: 0,
        privateReferencesProtected: 0,
        unresolvedReferences: 0,
      };
      for (const row of rows) {
        const r = resolveField(
          "commemorative_dates",
          row.id,
          "banner_url",
          row.bannerUrl,
          tStats
        );
        if (r.changed) {
          tStats.rowsUpdated += 1;
          if (!dryRun) {
            await tx
              .update(schema.commemorativeDates)
              .set({ bannerUrl: r.next ?? null, updatedAt: new Date() })
              .where(eq(schema.commemorativeDates.id, row.id));
          }
        }
      }
      tablesSummary.push(tStats);
    }

    // 13. gift_lists & gift_list_items
    {
      const rows = (await tx.select().from(schema.giftLists)) as Array<
        typeof schema.giftLists.$inferSelect
      >;
      const tStats: StorageReferenceTableUpdate = {
        table: "gift_lists",
        rowsScanned: rows.length,
        rowsUpdated: 0,
        referencesUpdated: 0,
        privateReferencesProtected: 0,
        unresolvedReferences: 0,
      };
      for (const row of rows) {
        const r = resolveField("gift_lists", row.id, "banner_url", row.bannerUrl, tStats);
        if (r.changed) {
          tStats.rowsUpdated += 1;
          if (!dryRun) {
            await tx
              .update(schema.giftLists)
              .set({ bannerUrl: r.next ?? null, updatedAt: new Date() })
              .where(eq(schema.giftLists.id, row.id));
          }
        }
      }
      tablesSummary.push(tStats);
    }
    {
      const rows = (await tx.select().from(schema.giftListItems)) as Array<
        typeof schema.giftListItems.$inferSelect
      >;
      const tStats: StorageReferenceTableUpdate = {
        table: "gift_list_items",
        rowsScanned: rows.length,
        rowsUpdated: 0,
        referencesUpdated: 0,
        privateReferencesProtected: 0,
        unresolvedReferences: 0,
      };
      for (const row of rows) {
        const r = resolveField("gift_list_items", row.id, "image_url", row.imageUrl, tStats);
        if (r.changed) {
          tStats.rowsUpdated += 1;
          if (!dryRun) {
            await tx
              .update(schema.giftListItems)
              .set({ imageUrl: r.next ?? null })
              .where(eq(schema.giftListItems.id, row.id));
          }
        }
      }
      tablesSummary.push(tStats);
    }

    // 14. customers (avatar_url)
    {
      const rows = (await tx.select().from(schema.customers)) as Array<
        typeof schema.customers.$inferSelect
      >;
      const tStats: StorageReferenceTableUpdate = {
        table: "customers",
        rowsScanned: rows.length,
        rowsUpdated: 0,
        referencesUpdated: 0,
        privateReferencesProtected: 0,
        unresolvedReferences: 0,
      };
      for (const row of rows) {
        const r = resolveField("customers", row.id, "avatar_url", row.avatarUrl, tStats);
        if (r.changed) {
          tStats.rowsUpdated += 1;
          if (!dryRun) {
            await tx
              .update(schema.customers)
              .set({ avatarUrl: r.next ?? null, updatedAt: new Date() })
              .where(eq(schema.customers.id, row.id));
          }
        }
      }
      tablesSummary.push(tStats);
    }

    // 15. institutional_settings (JSONB settings_payload — logos, fotos sobre nós, catálogos PDF)
    {
      const rows = (await tx.select().from(schema.institutionalSettings)) as Array<
        typeof schema.institutionalSettings.$inferSelect
      >;
      const tStats: StorageReferenceTableUpdate = {
        table: "institutional_settings",
        rowsScanned: rows.length,
        rowsUpdated: 0,
        referencesUpdated: 0,
        privateReferencesProtected: 0,
        unresolvedReferences: 0,
      };
      for (const row of rows) {
        const deepStats = { updated: 0, privateProtected: 0, unresolved: 0 };
        const res = rewriteJsonDeep(row.settingsPayload, index, deepStats, (rawRef) =>
          recordUnresolved("institutional_settings", row.id, "settings_payload", rawRef)
        );
        tStats.referencesUpdated += deepStats.updated;
        tStats.privateReferencesProtected += deepStats.privateProtected;
        tStats.unresolvedReferences += deepStats.unresolved;
        if (res.changed) {
          tStats.rowsUpdated += 1;
          if (!dryRun) {
            await tx
              .update(schema.institutionalSettings)
              .set({
                settingsPayload: res.value as Record<string, unknown>,
                updatedAt: new Date(),
              })
              .where(eq(schema.institutionalSettings.id, row.id));
          }
        }
      }
      tablesSummary.push(tStats);
    }
  });

  return {
    totalTablesScanned: tablesSummary.length,
    totalRowsUpdated: tablesSummary.reduce((acc, t) => acc + t.rowsUpdated, 0),
    totalReferencesUpdated: tablesSummary.reduce((acc, t) => acc + t.referencesUpdated, 0),
    totalPrivateReferencesProtected: tablesSummary.reduce(
      (acc, t) => acc + t.privateReferencesProtected,
      0
    ),
    totalUnresolvedReferences: tablesSummary.reduce(
      (acc, t) => acc + t.unresolvedReferences,
      0
    ),
    legacyMappingsUpserted,
    tables: tablesSummary,
  };
}
