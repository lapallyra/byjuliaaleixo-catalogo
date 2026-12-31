import { eq, sql } from "drizzle-orm";
import * as schema from "../../apps/api/src/db/schema.js";
import {
  asArray,
  asBoolean,
  asFiniteNumber,
  asInteger,
  asNullableString,
  asRecord,
  asString,
  deterministicUuid,
  normalizeDepartmentKey,
  normalizeDigits,
  normalizeEmail,
  normalizeSlug,
  toCost6,
  toDateStr,
  toMoney,
  toNullableCost6,
  toNullableMoney,
  toNullablePgDate,
  toPgDate,
  toQty3,
} from "./helpers.js";
import {
  addChildCount,
  createEmptyResult,
  type AnyMigrationDb,
  type MigrationRuntimeContext,
  type SourceHandlerResult,
} from "./importer-context.js";

const DEFAULT_OFFICIAL_PALETTE: Record<string, string> = {
  royalBlue: "#0F2C59",
  gold: "#D4AF37",
  goldDark: "#A88334",
  cream: "#FAF8F5",
  white: "#FFFFFF",
};

const VALID_ADMIN_ROLES = new Set([
  "ADMINISTRADOR",
  "ATENDIMENTO",
  "PRODUCAO",
  "FINANCEIRO",
]);

const VALID_EQUIPMENT_UNITS = new Set([
  "minutos",
  "horas",
  "impressoes",
  "cortes",
  "operacoes",
]);

const VALID_EQUIPMENT_STATUS = new Set([
  "disponivel",
  "em_manutencao",
  "inoperante",
]);

export async function migrateAuthUsers(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const users = ctx.readAuthUsers();
  result.sourceRead = users.length;

  for (const user of users) {
    result.lastProcessedDocId = user.uid;
    const email = normalizeEmail(user.email) ?? `${user.uid}@firebase.legacy.local`;
    const claims = asRecord(user.customClaims);
    const rawRole = asString(claims.role, "CUSTOMER").toUpperCase();
    const role = VALID_ADMIN_ROLES.has(rawRole) ? rawRole : "CUSTOMER";
    const id = deterministicUuid("legacy_identity_map", user.uid);
    const createdAt = toPgDate(user.creationTime);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.legacyIdentityMap)
        .values({
          id,
          firebaseUid: user.uid,
          supabaseUid: null,
          sourceEmail: email,
          role,
          isActive: !user.disabled,
          metadata: {
            displayName: user.displayName ?? null,
            emailVerified: Boolean(user.emailVerified),
            providers: user.providers ?? [],
            lastSignInTime: user.lastSignInTime ?? null,
            customClaims: claims,
          },
          createdAt,
        })
        .onConflictDoUpdate({
          target: schema.legacyIdentityMap.firebaseUid,
          set: {
            sourceEmail: email,
            role,
            isActive: !user.disabled,
            metadata: {
              displayName: user.displayName ?? null,
              emailVerified: Boolean(user.emailVerified),
              providers: user.providers ?? [],
              lastSignInTime: user.lastSignInTime ?? null,
              customClaims: claims,
            },
            updatedAt: sql`NOW()`,
          },
        });
    }

    ctx.authUidToIdentityMapId.set(user.uid, id);
    ctx.emailToIdentityMapId.set(email, id);
    await ctx.registerMapping(tx, {
      firebaseCollection: "auth/users",
      firebaseDocId: user.uid,
      postgresTable: "legacy_identity_map",
      postgresRecordId: id,
      metadata: { role },
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateAdminUsers(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("admin_users");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const email = normalizeEmail(d.email ?? d.userEmail ?? (doc.record.id.includes("@") ? doc.record.id : null));
    if (!email) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "incomplete_required_field",
        collection: "admin_users",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: "Documento admin_users sem e-mail obrigatório.",
        resolution: "Quarentenado no relatório de conferência; não inserido em admin_users.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const rawRole = asString(d.role ?? d.funcao ?? "ATENDIMENTO").toUpperCase();
    let role = rawRole;
    if (!VALID_ADMIN_ROLES.has(role)) {
      ctx.recordInconsistency({
        severity: "warning",
        category: "schema_normalization",
        collection: "admin_users",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Papel administrativo desconhecido ("${rawRole}").`,
        resolution: 'Normalizado para "ATENDIMENTO" (menor privilégio).',
        originalDocument: d,
      });
      role = "ATENDIMENTO";
      result.warnings += 1;
    }

    const authUid = asNullableString(d.uid ?? d.authUid);
    const identityMapId =
      (authUid ? ctx.authUidToIdentityMapId.get(authUid) : undefined) ??
      ctx.emailToIdentityMapId.get(email) ??
      null;
    const id = deterministicUuid("admin_users", doc.record.id);
    const name = asString(d.name ?? d.displayName, email.split("@")[0]);
    const active = d.active === undefined ? asString(d.status, "ativo").toLowerCase() !== "inativo" : asBoolean(d.active, true);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.adminUsers)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          authUid,
          identityMapId,
          name,
          email,
          role,
          active,
          lastLoginAt: toNullablePgDate(d.lastLoginAt),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.adminUsers.email,
          set: {
            legacyFirebaseId: doc.record.id,
            authUid,
            identityMapId,
            name,
            role,
            active,
            lastLoginAt: toNullablePgDate(d.lastLoginAt),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "admin_users",
      firebaseDocId: doc.record.id,
      postgresTable: "admin_users",
      postgresRecordId: id,
      metadata: { role, active },
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateSkuCounters(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("sku_counters");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const prefix = asString(d.prefix ?? doc.record.id).trim().toUpperCase();
    const rawSeq = asFiniteNumber(d.lastSequence ?? d.last_sequence ?? d.count ?? d.value ?? d.seq);
    if (!prefix || rawSeq === null || rawSeq < 0) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "invalid_value",
        collection: "sku_counters",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Contador SKU inválido (prefix="${prefix}", seq="${String(rawSeq)}").`,
        resolution: "Quarentenado no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const lastSequence = Math.trunc(rawSeq);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.skuCounters)
        .values({ prefix, lastSequence, updatedAt })
        .onConflictDoUpdate({
          target: schema.skuCounters.prefix,
          set: {
            lastSequence: sql`GREATEST(${schema.skuCounters.lastSequence}, ${lastSequence})`,
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "sku_counters",
      firebaseDocId: doc.record.id,
      postgresTable: "sku_counters",
      postgresRecordId: prefix,
      legacyCode: prefix,
      metadata: { lastSequence },
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateSettingsCollection(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext,
  collectionName: "public_settings" | "appConfig" | "settings" | "crmSettings"
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs(collectionName);
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  const baseScopeMap: Record<typeof collectionName, string> = {
    public_settings: "public_settings",
    appConfig: "app_config",
    settings: "system_settings",
    crmSettings: "crm_settings",
  };

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: collectionName,
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const settingScope =
      doc.record.id === "default" || doc.record.id === "main" || doc.record.id === "global"
        ? baseScopeMap[collectionName]
        : `${baseScopeMap[collectionName]}:${doc.record.id}`;
    const legacyCompositeId = `${collectionName}:${doc.record.id}`;
    const id = deterministicUuid("institutional_settings", `${settingScope}:${companyId}`);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    const paletteRaw = asRecord(d.officialPalette ?? d.colorPalette);
    const officialPalette: Record<string, string> =
      Object.keys(paletteRaw).length > 0
        ? Object.fromEntries(Object.entries(paletteRaw).map(([k, v]) => [k, asString(v)]))
        : DEFAULT_OFFICIAL_PALETTE;

    if (!ctx.dryRun) {
      await tx
        .insert(schema.institutionalSettings)
        .values({
          id,
          legacyFirebaseId: legacyCompositeId,
          settingScope,
          companyId,
          storeName: asString(d.storeName ?? d.companyName, "LA PALLYRA"),
          storeLegalName: asNullableString(d.storeLegalName ?? d.legalName),
          storeSlogan: asNullableString(d.storeSlogan ?? d.slogan),
          storeCnpj: asNullableString(d.storeCnpj ?? d.cnpj),
          orderPrefix: asString(d.orderPrefix, "MD"),
          officialPalette,
          settingsPayload: d,
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: [
            schema.institutionalSettings.settingScope,
            schema.institutionalSettings.companyId,
          ],
          set: {
            legacyFirebaseId: legacyCompositeId,
            storeName: asString(d.storeName ?? d.companyName, "LA PALLYRA"),
            storeLegalName: asNullableString(d.storeLegalName ?? d.legalName),
            storeSlogan: asNullableString(d.storeSlogan ?? d.slogan),
            storeCnpj: asNullableString(d.storeCnpj ?? d.cnpj),
            orderPrefix: asString(d.orderPrefix, "MD"),
            officialPalette,
            settingsPayload: d,
            updatedAt,
          },
        });

      // Se documento contém configurações de aparência/status/prioridade, sincroniza appearance_status_settings
      if (d.adminTheme || d.priorityRules || d.statusConfigs) {
        const rawTheme = asString(d.adminTheme, "clean").toLowerCase();
        const adminTheme = rawTheme === "dark" ? "dark" : "clean";
        const settingKey = asString(d.settingKey, doc.record.id === "appearance" ? "default" : `legacy:${doc.record.id}`);
        await tx
          .insert(schema.appearanceStatusSettings)
          .values({
            id: deterministicUuid("appearance_status_settings", `${companyId}:${settingKey}`),
            companyId,
            userIdentityKey: asNullableString(d.userIdentityKey),
            settingKey,
            adminTheme,
            colorPalette: officialPalette,
            priorityRules: asArray<Record<string, unknown>>(d.priorityRules),
            statusConfigs: asArray<Record<string, unknown>>(d.statusConfigs),
            isDefault: settingKey === "default",
            createdAt,
            updatedAt,
          })
          .onConflictDoUpdate({
            target: [
              schema.appearanceStatusSettings.companyId,
              schema.appearanceStatusSettings.settingKey,
            ],
            set: {
              adminTheme,
              colorPalette: officialPalette,
              priorityRules: asArray<Record<string, unknown>>(d.priorityRules),
              statusConfigs: asArray<Record<string, unknown>>(d.statusConfigs),
              updatedAt,
            },
          });
        addChildCount(result, "appearance_status_settings");
      }
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: collectionName,
      firebaseDocId: doc.record.id,
      postgresTable: "institutional_settings",
      postgresRecordId: id,
      companyId,
      metadata: { settingScope },
    });
    result.imported += 1;
  }

  return result;
}

export async function indexStorageMetadata(
  _tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const entries = ctx.readStorageMetadata();
  result.sourceRead = entries.length;

  for (const item of entries) {
    const cleanPath = item.name.replace(/^\/+/, "");
    ctx.storageByPath.set(cleanPath, item);
    const baseName = cleanPath.split("/").pop();
    if (baseName) {
      ctx.storageByFileName.set(baseName, item);
    }
    result.lastProcessedDocId = cleanPath;
    result.imported += 1;
  }
  return result;
}

export async function migrateMediaFolders(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("media_folders");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  // Passo 1: inserir todas as pastas sem parentFolderId (evita ordem dependente)
  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "media_folders",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("media_folders", doc.record.id);
    const name = asString(d.name ?? d.title, doc.record.id);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.mediaFolders)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          parentFolderId: null,
          companyId,
          name,
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.mediaFolders.legacyFirebaseId,
          set: { companyId, name, updatedAt },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "media_folders",
      firebaseDocId: doc.record.id,
      postgresTable: "media_folders",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  // Passo 2: vincular parentFolderId quando houver
  if (!ctx.dryRun) {
    for (const doc of docs) {
      const parentLegacyId = asNullableString(doc.data.parentFolderId ?? doc.data.parentId);
      if (!parentLegacyId) continue;
      const parentUuid = ctx.getMappedId("media_folders", parentLegacyId);
      const selfUuid = ctx.getMappedId("media_folders", doc.record.id);
      if (parentUuid && selfUuid && parentUuid !== selfUuid) {
        await tx
          .update(schema.mediaFolders)
          .set({ parentFolderId: parentUuid })
          .where(eq(schema.mediaFolders.id, selfUuid));
      }
    }
  }

  return result;
}

export async function migrateMediaFiles(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("media_files");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const id = deterministicUuid("media_files", doc.record.id);
    const folderLegacyId = asNullableString(d.folderId);
    const folderId = ctx.getMappedId("media_folders", folderLegacyId);
    const rawStoragePath = asNullableString(d.storagePath ?? d.path);
    const url = asString(d.url ?? d.downloadUrl, "");
    const storageMatch = ctx.findStorageMatch(rawStoragePath, url || asNullableString(d.name));
    if (storageMatch) ctx.storageMetadataReferenced += 1;

    const storagePath = rawStoragePath ?? storageMatch?.name ?? null;
    const storageBucket = asNullableString(d.storageBucket) ?? (storagePath ? "public-media" : null);
    const name = asString(d.name ?? d.fileName, doc.record.id);
    const format = asString(d.format ?? d.contentType ?? storageMatch?.contentType, "image/webp");
    const sizeBytes = asInteger(d.sizeBytes ?? d.size ?? storageMatch?.sizeBytes, 0);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.mediaFiles)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          folderId,
          name,
          url,
          storageBucket,
          storagePath,
          format,
          sizeBytes: Math.max(0, sizeBytes),
          dimensions: asNullableString(d.dimensions),
          origin: asString(d.origin, "Central de Mídia"),
          preservesAlpha: asBoolean(d.preservesAlpha, true),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.mediaFiles.legacyFirebaseId,
          set: {
            folderId,
            name,
            url,
            storageBucket,
            storagePath,
            format,
            sizeBytes: Math.max(0, sizeBytes),
            dimensions: asNullableString(d.dimensions),
            origin: asString(d.origin, "Central de Mídia"),
            preservesAlpha: asBoolean(d.preservesAlpha, true),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "media_files",
      firebaseDocId: doc.record.id,
      postgresTable: "media_files",
      postgresRecordId: id,
      metadata: { storagePath, sha256: storageMatch?.sha256 ?? null },
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateProductCategories(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("product_categories");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "product_categories",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("product_categories", doc.record.id);
    const name = asString(d.name, doc.record.id);
    const normalizedName = normalizeSlug(asString(d.normalizedName, name));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.productCategories)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          name,
          normalizedName,
          active: asBoolean(d.active, true),
          displayOrder: asInteger(d.displayOrder ?? d.order, 0),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.productCategories.legacyFirebaseId,
          set: {
            companyId,
            name,
            normalizedName,
            active: asBoolean(d.active, true),
            displayOrder: asInteger(d.displayOrder ?? d.order, 0),
            updatedAt,
          },
        });
    }

    ctx.productCategoryNameToId.set(normalizedName, id);
    await ctx.registerMapping(tx, {
      firebaseCollection: "product_categories",
      firebaseDocId: doc.record.id,
      postgresTable: "product_categories",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateProductSubcategories(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("product_subcategories");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "product_subcategories",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const categoryLegacyId = asNullableString(d.categoryId);
    const categoryId =
      ctx.getMappedId("product_categories", categoryLegacyId) ??
      (d.categoryName ? ctx.productCategoryNameToId.get(normalizeSlug(asString(d.categoryName))) ?? null : null);

    if (!categoryId) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "missing_reference",
        collection: "product_subcategories",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Subcategoria de produto referencia categoryId ausente ("${categoryLegacyId ?? ""}").`,
        resolution: "Quarentenada no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const id = deterministicUuid("product_subcategories", doc.record.id);
    const name = asString(d.name, doc.record.id);
    const normalizedName = normalizeSlug(asString(d.normalizedName, name));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.productSubcategories)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          categoryId,
          companyId,
          name,
          normalizedName,
          active: asBoolean(d.active, true),
          displayOrder: asInteger(d.displayOrder ?? d.order, 0),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.productSubcategories.legacyFirebaseId,
          set: {
            categoryId,
            companyId,
            name,
            normalizedName,
            active: asBoolean(d.active, true),
            displayOrder: asInteger(d.displayOrder ?? d.order, 0),
            updatedAt,
          },
        });
    }

    ctx.productSubcategoryNameToId.set(normalizedName, id);
    await ctx.registerMapping(tx, {
      firebaseCollection: "product_subcategories",
      firebaseDocId: doc.record.id,
      postgresTable: "product_subcategories",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateProductTypes(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("product_types");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "product_types",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const categoryId = ctx.getMappedId("product_categories", asNullableString(d.categoryId));
    const subcategoryId = ctx.getMappedId("product_subcategories", asNullableString(d.subcategoryId));

    if (!categoryId || !subcategoryId) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "missing_reference",
        collection: "product_types",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: "product_types sem categoryId ou subcategoryId resolvível.",
        resolution: "Quarentenado no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const id = deterministicUuid("product_types", doc.record.id);
    const name = asString(d.name, doc.record.id);
    const normalizedName = normalizeSlug(asString(d.normalizedName, name));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.productTypes)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          categoryId,
          subcategoryId,
          companyId,
          name,
          normalizedName,
          active: asBoolean(d.active, true),
          displayOrder: asInteger(d.displayOrder ?? d.order, 0),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.productTypes.legacyFirebaseId,
          set: {
            categoryId,
            subcategoryId,
            companyId,
            name,
            normalizedName,
            active: asBoolean(d.active, true),
            displayOrder: asInteger(d.displayOrder ?? d.order, 0),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "product_types",
      firebaseDocId: doc.record.id,
      postgresTable: "product_types",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateInsumoCategories(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("insumo_categories");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  const validScopes = new Set(["insumo", "componente", "equipamento"]);

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "insumo_categories",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const rawScope = asString(d.scope, "insumo").toLowerCase();
    const scope = validScopes.has(rawScope) ? rawScope : "insumo";
    const id = deterministicUuid("insumo_categories", doc.record.id);
    const name = asString(d.name, doc.record.id);
    const normalizedName = normalizeSlug(asString(d.normalizedName, name));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.insumoCategories)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          scope,
          name,
          normalizedName,
          active: asBoolean(d.active, true),
          displayOrder: asInteger(d.displayOrder ?? d.order, 0),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.insumoCategories.legacyFirebaseId,
          set: {
            companyId,
            scope,
            name,
            normalizedName,
            active: asBoolean(d.active, true),
            displayOrder: asInteger(d.displayOrder ?? d.order, 0),
            updatedAt,
          },
        });
    }

    ctx.insumoCategoryNameToId.set(normalizedName, id);
    await ctx.registerMapping(tx, {
      firebaseCollection: "insumo_categories",
      firebaseDocId: doc.record.id,
      postgresTable: "insumo_categories",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateInsumoSubcategories(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("insumo_subcategories");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "insumo_subcategories",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const categoryId = ctx.getMappedId("insumo_categories", asNullableString(d.categoryId));
    if (!categoryId) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "missing_reference",
        collection: "insumo_subcategories",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: "insumo_subcategories referencia insumo_category ausente.",
        resolution: "Quarentenado no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const id = deterministicUuid("insumo_subcategories", doc.record.id);
    const name = asString(d.name, doc.record.id);
    const normalizedName = normalizeSlug(asString(d.normalizedName, name));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.insumoSubcategories)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          categoryId,
          companyId,
          scope: asString(d.scope, "insumo"),
          name,
          normalizedName,
          active: asBoolean(d.active, true),
          displayOrder: asInteger(d.displayOrder ?? d.order, 0),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.insumoSubcategories.legacyFirebaseId,
          set: {
            categoryId,
            companyId,
            scope: asString(d.scope, "insumo"),
            name,
            normalizedName,
            active: asBoolean(d.active, true),
            displayOrder: asInteger(d.displayOrder ?? d.order, 0),
            updatedAt,
          },
        });
    }

    ctx.insumoSubcategoryNameToId.set(normalizedName, id);
    await ctx.registerMapping(tx, {
      firebaseCollection: "insumo_subcategories",
      firebaseDocId: doc.record.id,
      postgresTable: "insumo_subcategories",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateSuppliers(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("suppliers");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "suppliers",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("suppliers", doc.record.id);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);
    const ratingNum = asFiniteNumber(d.rating);
    const rating = ratingNum !== null ? Math.max(0, Math.min(5, ratingNum)).toFixed(2) : null;

    if (!ctx.dryRun) {
      await tx
        .insert(schema.suppliers)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          name: asString(d.name, doc.record.id),
          contactName: asNullableString(d.contactName ?? d.contact),
          phone: asString(d.phone, ""),
          email: normalizeEmail(d.email),
          cnpj: normalizeDigits(d.cnpj),
          address: asNullableString(d.address),
          rating,
          tags: asArray<string>(d.tags).map((t) => asString(t)),
          active: asBoolean(d.active, true),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.suppliers.legacyFirebaseId,
          set: {
            companyId,
            name: asString(d.name, doc.record.id),
            contactName: asNullableString(d.contactName ?? d.contact),
            phone: asString(d.phone, ""),
            email: normalizeEmail(d.email),
            cnpj: normalizeDigits(d.cnpj),
            address: asNullableString(d.address),
            rating,
            tags: asArray<string>(d.tags).map((t) => asString(t)),
            active: asBoolean(d.active, true),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "suppliers",
      firebaseDocId: doc.record.id,
      postgresTable: "suppliers",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateEquipments(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("equipamentos");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "equipamentos",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("equipments", doc.record.id);
    const rawUnit = asString(d.usageUnit ?? d.unidadeUso, "minutos").toLowerCase();
    const usageUnit = VALID_EQUIPMENT_UNITS.has(rawUnit) ? rawUnit : "minutos";
    const rawStatus = asString(d.status, "disponivel").toLowerCase();
    const status = VALID_EQUIPMENT_STATUS.has(rawStatus) ? rawStatus : "disponivel";
    const categoryId = ctx.getMappedId("insumo_categories", asNullableString(d.categoryId));
    const subcategoryId = ctx.getMappedId("insumo_subcategories", asNullableString(d.subcategoryId));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.equipments)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          code: asString(d.code ?? d.sku, `EQP-${doc.record.id.slice(0, 8)}`),
          companyId,
          name: asString(d.name, doc.record.id),
          brand: asString(d.brand, ""),
          model: asString(d.model, ""),
          categoryId,
          subcategoryId,
          legacyCategory: asString(d.category ?? d.legacyCategory, ""),
          legacySubcategory: asNullableString(d.subcategory ?? d.legacySubcategory),
          acquisitionValue: toMoney(Math.max(0, asFiniteNumber(d.acquisitionValue ?? d.valorAquisicao) ?? 0)),
          residualValue: toMoney(Math.max(0, asFiniteNumber(d.residualValue ?? d.valorResidual) ?? 0)),
          acquisitionDate: toDateStr(d.acquisitionDate ?? d.dataAquisicao) ?? "",
          estimatedUsefulLife: toCost6(Math.max(0, asFiniteNumber(d.estimatedUsefulLife ?? d.vidaUtilEstimada) ?? 0)),
          usageUnit,
          wearRatePerUnit: toCost6(Math.max(0, asFiniteNumber(d.wearRatePerUnit ?? d.taxaDesgaste) ?? 0)),
          accumulatedUsage: toCost6(Math.max(0, asFiniteNumber(d.accumulatedUsage ?? d.usoAcumulado) ?? 0)),
          maintenanceEstimatedCost: toMoney(Math.max(0, asFiniteNumber(d.maintenanceEstimatedCost) ?? 0)),
          maintenanceInterval: toCost6(Math.max(0, asFiniteNumber(d.maintenanceInterval) ?? 0)),
          maintenanceRatePerUnit: toCost6(Math.max(0, asFiniteNumber(d.maintenanceRatePerUnit) ?? 0)),
          lastMaintenanceAt: toDateStr(d.lastMaintenanceAt),
          lastMaintenanceUsage: toCost6(Math.max(0, asFiniteNumber(d.lastMaintenanceUsage) ?? 0)),
          nextMaintenanceAt: toDateStr(d.nextMaintenanceAt),
          nextMaintenanceUsage: toNullableCost6(d.nextMaintenanceUsage),
          status,
          notes: asNullableString(d.notes),
          isActive: asBoolean(d.isActive ?? d.active, true),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.equipments.legacyFirebaseId,
          set: {
            code: asString(d.code ?? d.sku, `EQP-${doc.record.id.slice(0, 8)}`),
            companyId,
            name: asString(d.name, doc.record.id),
            accumulatedUsage: toCost6(Math.max(0, asFiniteNumber(d.accumulatedUsage ?? d.usoAcumulado) ?? 0)),
            status,
            updatedAt,
          },
        });

      const maintenances = asArray<Record<string, unknown>>(d.maintenances ?? d.maintenanceHistory);
      await tx
        .delete(schema.equipmentMaintenances)
        .where(eq(schema.equipmentMaintenances.equipmentId, id));

      for (let i = 0; i < maintenances.length; i += 1) {
        const m = asRecord(maintenances[i]);
        const legacyRecId = asString(m.id, `${doc.record.id}:m:${i}`);
        await tx.insert(schema.equipmentMaintenances).values({
          id: deterministicUuid("equipment_maintenances", `${doc.record.id}:${legacyRecId}`),
          legacyRecordId: legacyRecId,
          equipmentId: id,
          maintenanceType: asString(m.type ?? m.maintenanceType, "preventiva"),
          maintenanceDate: toDateStr(m.date ?? m.maintenanceDate) ?? "2025-01-01",
          usageAtMaintenance: toCost6(Math.max(0, asFiniteNumber(m.usageAtMaintenance) ?? 0)),
          cost: toMoney(Math.max(0, asFiniteNumber(m.cost) ?? 0)),
          performedBy: asNullableString(m.performedBy),
          notes: asNullableString(m.notes),
          createdAt: toPgDate(m.createdAt ?? m.date, createdAt),
        });
        addChildCount(result, "equipment_maintenances");
      }
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "equipamentos",
      firebaseDocId: doc.record.id,
      postgresTable: "equipments",
      postgresRecordId: id,
      companyId,
      legacyCode: asNullableString(d.code),
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateInsumosOrComponentes(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext,
  sourceCollection: "insumos" | "componentes"
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs(sourceCollection);
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  const isComponenteCollection = sourceCollection === "componentes";

  // Passo 1: inserir/atualizar todos os insumos/componentes em `insumos`
  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: sourceCollection,
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const unitRes = ctx.ensureUnitCode(d.unit ?? d.unidade, "unid", {
      collection: sourceCollection,
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (unitRes.warned) result.warnings += 1;

    const pkgUnit = d.packageContentUnit
      ? ctx.ensureUnitCode(d.packageContentUnit, "unid", {
          collection: sourceCollection,
          docId: doc.record.id,
          path: doc.record.path,
          original: d,
        }).unitCode
      : null;

    const rawClass = asString(d.classification, isComponenteCollection ? "componente" : "insumo").toLowerCase();
    const classification =
      rawClass === "componente" || rawClass === "variacao" || rawClass === "insumo"
        ? rawClass
        : isComponenteCollection
        ? "componente"
        : "insumo";
    const isManufactured = isComponenteCollection || classification === "componente" || asBoolean(d.isManufactured, false);
    const rawProdMode = asString(d.productionMode, "estoque").toLowerCase();
    const productionMode = rawProdMode === "sob_encomenda" ? "sob_encomenda" : "estoque";

    const recipeYieldNum = asFiniteNumber(d.recipeYield ?? d.rendimento);
    const recipeYield = toCost6(recipeYieldNum && recipeYieldNum > 0 ? recipeYieldNum : 1);

    const rawUnitCost = asFiniteNumber(d.unitCost ?? d.costPrice ?? d.unitValue ?? d.custoUnitario) ?? 0;
    if (rawUnitCost < 0) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "invalid_value",
        collection: sourceCollection,
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Custo unitário negativo (${rawUnitCost}) viola constraint insumos_unit_cost_chk.`,
        resolution: "Quarentenado no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const legacyUniqueKey = isComponenteCollection ? `comp:${doc.record.id}` : doc.record.id;
    const id = deterministicUuid("insumos", legacyUniqueKey);
    const categoryId = ctx.getMappedId("insumo_categories", asNullableString(d.categoryId));
    const subcategoryId = ctx.getMappedId("insumo_subcategories", asNullableString(d.subcategoryId));
    const supplierId = ctx.getMappedId("suppliers", asNullableString(d.supplierId));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.insumos)
        .values({
          id,
          legacyFirebaseId: legacyUniqueKey,
          code: asString(d.code ?? d.sku, `${isComponenteCollection ? "CMP" : "INS"}-${doc.record.id.slice(0, 8)}`),
          companyId,
          name: asString(d.name, doc.record.id),
          classification,
          isManufactured,
          productionMode,
          recipeYield,
          computedRecipeTotalCost: toCost6(Math.max(0, asFiniteNumber(d.computedRecipeTotalCost) ?? 0)),
          categoryId,
          subcategoryId,
          legacyCategory: asString(d.category ?? d.legacyCategory, ""),
          legacySubcategory: asString(d.subcategory ?? d.legacySubcategory, ""),
          supplierId,
          supplierName: asNullableString(d.supplierName ?? d.fornecedor),
          brand: asNullableString(d.brand),
          unit: unitRes.unitCode,
          purchasePackageType: asNullableString(d.purchasePackageType),
          packagesPurchased: toNullableCost6(d.packagesPurchased),
          quantityPerPackage: toNullableCost6(d.quantityPerPackage),
          packageContentUnit: pkgUnit,
          totalPurchaseValue: toNullableMoney(d.totalPurchaseValue),
          totalConsumedUnitsAcquired: toNullableCost6(d.totalConsumedUnitsAcquired),
          usesYieldPricing: asBoolean(d.usesYieldPricing, false),
          yieldQuantity: toNullableCost6(d.yieldQuantity),
          quantity: toCost6(asFiniteNumber(d.quantity ?? d.stock) ?? 0),
          reservedQuantity: toCost6(Math.max(0, asFiniteNumber(d.reservedQuantity) ?? 0)),
          minQuantity: toCost6(Math.max(0, asFiniteNumber(d.minQuantity ?? d.minStock) ?? 0)),
          criticalLimit: toCost6(Math.max(0, asFiniteNumber(d.criticalLimit) ?? 0)),
          unitCost: toCost6(rawUnitCost),
          costPrice: toCost6(Math.max(0, asFiniteNumber(d.costPrice ?? rawUnitCost) ?? rawUnitCost)),
          unitValue: toCost6(Math.max(0, asFiniteNumber(d.unitValue ?? rawUnitCost) ?? rawUnitCost)),
          availableAsAddon: asBoolean(d.availableAsAddon, false),
          addonSalePrice: toNullableMoney(d.addonSalePrice),
          location: asNullableString(d.location),
          description: asNullableString(d.description),
          isActive: asBoolean(d.isActive ?? d.active, true),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.insumos.legacyFirebaseId,
          set: {
            code: asString(d.code ?? d.sku, `${isComponenteCollection ? "CMP" : "INS"}-${doc.record.id.slice(0, 8)}`),
            companyId,
            name: asString(d.name, doc.record.id),
            quantity: toCost6(asFiniteNumber(d.quantity ?? d.stock) ?? 0),
            reservedQuantity: toCost6(Math.max(0, asFiniteNumber(d.reservedQuantity) ?? 0)),
            unitCost: toCost6(rawUnitCost),
            costPrice: toCost6(Math.max(0, asFiniteNumber(d.costPrice ?? rawUnitCost) ?? rawUnitCost)),
            unitValue: toCost6(Math.max(0, asFiniteNumber(d.unitValue ?? rawUnitCost) ?? rawUnitCost)),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: sourceCollection,
      firebaseDocId: doc.record.id,
      postgresTable: "insumos",
      postgresRecordId: id,
      companyId,
      legacyCode: asNullableString(d.code),
      metadata: { classification, isManufactured },
    });
    result.imported += 1;
  }

  // Passo 2: para componentes fabricados, popular component_composition_items
  if (isComponenteCollection && !ctx.dryRun) {
    for (const doc of docs) {
      const parentId = ctx.getMappedId("componentes", doc.record.id);
      if (!parentId) continue;
      const items = asArray<Record<string, unknown>>(
        doc.data.composition ?? doc.data.compositionItems ?? doc.data.recipeItems ?? doc.data.insumos
      );
      if (items.length === 0) continue;

      await tx
        .delete(schema.componentCompositionItems)
        .where(eq(schema.componentCompositionItems.parentComponentId, parentId));

      const seenChildIds = new Set<string>();
      for (let i = 0; i < items.length; i += 1) {
        const item = asRecord(items[i]);
        const childLegacyId = asNullableString(item.insumoId ?? item.childInsumoId ?? item.componentId);
        const childId = ctx.resolveInsumoOrComponentId(childLegacyId);
        const qty = asFiniteNumber(item.quantity ?? item.qty);
        if (!childId || childId === parentId || !qty || qty <= 0 || seenChildIds.has(childId)) {
          ctx.recordInconsistency({
            severity: "warning",
            category: "missing_reference",
            collection: "componentes",
            firebaseDocId: doc.record.id,
            firebasePath: doc.record.path,
            reason: `Item de composição ignorado (child="${childLegacyId ?? ""}", qty="${String(qty)}").`,
            resolution: "Componente preservado; item inválido registrado para conferência.",
            originalDocument: item,
          });
          result.warnings += 1;
          continue;
        }
        seenChildIds.add(childId);
        const unit = ctx.ensureUnitCode(item.unit, "unid", {
          collection: "componentes",
          docId: doc.record.id,
          path: doc.record.path,
          original: item,
        }).unitCode;

        await tx.insert(schema.componentCompositionItems).values({
          id: deterministicUuid("component_composition_items", `${parentId}:${childId}`),
          parentComponentId: parentId,
          childInsumoId: childId,
          quantity: toCost6(qty),
          unit,
          displayOrder: i,
        });
        addChildCount(result, "component_composition_items");
      }
    }
  }

  return result;
}

export async function migrateAddons(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("addons");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "addons",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("addons", doc.record.id);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);
    const priceNum = Math.max(0, asFiniteNumber(d.price) ?? 0);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.addons)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          name: asString(d.name, doc.record.id),
          description: asNullableString(d.description),
          price: toMoney(priceNum),
          imageUrl: asString(d.imageUrl ?? d.image, ""),
          active: asBoolean(d.active, true),
          sourceType: asString(d.sourceType, "service"),
          sourceInsumoLegacyId: asNullableString(d.sourceInsumoId ?? d.sourceInsumoLegacyId),
          sourceCode: asNullableString(d.sourceCode),
          unit: asNullableString(d.unit),
          chargeMode: asString(d.chargeMode, "per_unit"),
          stock: d.stock !== undefined && d.stock !== null ? asInteger(d.stock, 0) : null,
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.addons.legacyFirebaseId,
          set: {
            companyId,
            name: asString(d.name, doc.record.id),
            price: toMoney(priceNum),
            active: asBoolean(d.active, true),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "addons",
      firebaseDocId: doc.record.id,
      postgresTable: "addons",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateProducts(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("products");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  const validSaleModes = new Set(["varejo", "atacado", "ambos"]);

  // Passo 1: inserir todos os produtos + filhos não auto-referenciais
  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "products",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const productName = asString(d.productName ?? d.name ?? d.title, "").trim();
    if (!productName) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "incomplete_required_field",
        collection: "products",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: "Produto sem nome obrigatório (productName/name).",
        resolution: "Quarentenado no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const id = deterministicUuid("products", doc.record.id);
    const rawSaleMode = asString(d.saleMode, "varejo").toLowerCase();
    const saleMode = validSaleModes.has(rawSaleMode) ? rawSaleMode : "varejo";
    const categoryId =
      ctx.getMappedId("product_categories", asNullableString(d.categoryId)) ??
      (d.category ? ctx.productCategoryNameToId.get(normalizeSlug(asString(d.category))) ?? null : null);
    const subcategoryId =
      ctx.getMappedId("product_subcategories", asNullableString(d.subcategoryId)) ??
      (d.subcategory ? ctx.productSubcategoryNameToId.get(normalizeSlug(asString(d.subcategory))) ?? null : null);
    const productTypeId = ctx.getMappedId("product_types", asNullableString(d.productTypeId));

    const retailPrice = Math.max(0, asFiniteNumber(d.retailPrice ?? d.currentPrice ?? d.price) ?? 0);
    const wholesalePrice = Math.max(0, asFiniteNumber(d.wholesalePrice) ?? 0);
    const currentPrice = Math.max(0, asFiniteNumber(d.currentPrice ?? retailPrice) ?? retailPrice);
    const originalPrice = Math.max(0, asFiniteNumber(d.originalPrice ?? currentPrice) ?? currentPrice);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.products)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          code: asString(d.code ?? d.sku, `PRD-${doc.record.id.slice(0, 8)}`),
          companyId,
          productName,
          slug: asNullableString(d.slug) ?? normalizeSlug(productName),
          description: asString(d.description, ""),
          productTypeKind: asString(d.productTypeKind ?? d.tipoProduto, "fabricado"),
          saleMode,
          isWholesaleEnabled: asBoolean(d.isWholesaleEnabled, saleMode !== "varejo"),
          wholesalePersonalizationEnabled: asBoolean(d.wholesalePersonalizationEnabled, false),
          wholesalePersonalizationRequired: asBoolean(d.wholesalePersonalizationRequired, false),
          wholesalePersonalizationLabel: asNullableString(d.wholesalePersonalizationLabel),
          wholesalePersonalizationCharLimit: d.wholesalePersonalizationCharLimit ? asInteger(d.wholesalePersonalizationCharLimit) : null,
          retailPrice: toMoney(retailPrice),
          wholesalePrice: toMoney(wholesalePrice),
          wholesaleMinQty: Math.max(1, asInteger(d.wholesaleMinQty, 1)),
          wholesaleMaxQty: d.wholesaleMaxQty ? asInteger(d.wholesaleMaxQty) : null,
          originalPrice: toMoney(originalPrice),
          currentPrice: toMoney(currentPrice),
          estimatedCost: toMoney(Math.max(0, asFiniteNumber(d.estimatedCost) ?? 0)),
          manufacturingCost: toMoney(Math.max(0, asFiniteNumber(d.manufacturingCost) ?? 0)),
          profitMargin: toMoney(asFiniteNumber(d.profitMargin) ?? 0),
          categoryId,
          subcategoryId,
          productTypeId,
          legacyCategory: asString(d.category ?? d.legacyCategory, ""),
          legacySubcategory: asString(d.subcategory ?? d.legacySubcategory, ""),
          legacyProductType: asNullableString(d.productType ?? d.legacyProductType),
          mainImage: asString(d.mainImage ?? d.imageUrl, ""),
          hoverImage: asNullableString(d.hoverImage),
          galleryImages: asArray<string>(d.galleryImages ?? d.images).map((u) => asString(u)),
          imageSettings: d.imageSettings ? asRecord(d.imageSettings) : null,
          isVisible: asBoolean(d.isVisible, true),
          isFeatured: asBoolean(d.isFeatured, false),
          activeInCatalog: asBoolean(d.activeInCatalog ?? d.active, true),
          isExclusive: asBoolean(d.isExclusive, false),
          isLastUnits: asBoolean(d.isLastUnits, false),
          isKit: asBoolean(d.isKit, false),
          kitType: asNullableString(d.kitType),
          kitDiscountPercentage: toNullableMoney(d.kitDiscountPercentage),
          stock: Math.max(0, asInteger(d.stock, 0)),
          minStock: Math.max(0, asInteger(d.minStock, 0)),
          variationStockMode: asString(d.variationStockMode, "per_option"),
          productionTimeDays: Math.max(0, asInteger(d.productionTimeDays, 0)),
          productionLeadTimeTiers: d.productionLeadTimeTiers ? asArray<Record<string, unknown>>(d.productionLeadTimeTiers) : null,
          weightGrams: toNullableMoney(d.weightGrams ?? d.weight),
          dimensionsCm: d.dimensionsCm ? (asRecord(d.dimensionsCm) as Record<string, number>) : null,
          personalizationSchema: asArray<Record<string, unknown>>(d.personalizationSchema ?? d.personalizationFields),
          seoTitle: asNullableString(d.seoTitle),
          seoDescription: asNullableString(d.seoDescription),
          seoKeywords: asNullableString(d.seoKeywords),
          displayOrder: asInteger(d.displayOrder, 0),
          salesCount: Math.max(0, asInteger(d.salesCount, 0)),
          clicksCount: Math.max(0, asInteger(d.clicksCount, 0)),
          legacyRawSnapshot: d,
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.products.legacyFirebaseId,
          set: {
            code: asString(d.code ?? d.sku, `PRD-${doc.record.id.slice(0, 8)}`),
            companyId,
            productName,
            retailPrice: toMoney(retailPrice),
            wholesalePrice: toMoney(wholesalePrice),
            currentPrice: toMoney(currentPrice),
            stock: Math.max(0, asInteger(d.stock, 0)),
            activeInCatalog: asBoolean(d.activeInCatalog ?? d.active, true),
            legacyRawSnapshot: d,
            updatedAt,
          },
        });

      // Variações (grupos + opções)
      await tx.delete(schema.productVariationGroups).where(eq(schema.productVariationGroups.productId, id));
      const variationGroups = asArray<Record<string, unknown>>(d.variations ?? d.variationGroups);
      for (let gIdx = 0; gIdx < variationGroups.length; gIdx += 1) {
        const g = asRecord(variationGroups[gIdx]);
        const groupId = deterministicUuid("product_variation_groups", `${doc.record.id}:${gIdx}:${asString(g.id ?? g.name)}`);
        await tx.insert(schema.productVariationGroups).values({
          id: groupId,
          productId: id,
          legacyVariationId: asNullableString(g.id),
          name: asString(g.name, `Variação ${gIdx + 1}`),
          unit: asNullableString(g.unit),
          selectionType: asString(g.selectionType, "single"),
          isBasePriceGroup: asBoolean(g.isBasePriceGroup, false),
          displayOrder: gIdx,
        });
        addChildCount(result, "product_variation_groups");

        const options = asArray<Record<string, unknown>>(g.options);
        for (let oIdx = 0; oIdx < options.length; oIdx += 1) {
          const o = asRecord(options[oIdx]);
          await tx.insert(schema.productVariationOptions).values({
            id: deterministicUuid("product_variation_options", `${groupId}:${oIdx}:${asString(o.id ?? o.name)}`),
            groupId,
            productId: id,
            legacyOptionId: asNullableString(o.id),
            name: asString(o.name, `Opção ${oIdx + 1}`),
            description: asNullableString(o.description),
            priceMode: asString(o.priceMode, "none"),
            priceDelta: toMoney(asFiniteNumber(o.priceDelta) ?? 0),
            ownPrice: toNullableMoney(o.ownPrice),
            legacyPrice: toMoney(asFiniteNumber(o.price ?? o.legacyPrice) ?? 0),
            stockControlled: asBoolean(o.stockControlled, false),
            stock: Math.max(0, asInteger(o.stock, 0)),
            reservedStock: Math.max(0, asInteger(o.reservedStock, 0)),
            active: asBoolean(o.active, true),
            sku: asNullableString(o.sku),
            weightGrams: toNullableMoney(o.weightGrams),
            imageUrl: asNullableString(o.imageUrl),
            stockId: asNullableString(o.stockId),
            displayOrder: oIdx,
          });
          addChildCount(result, "product_variation_options");
        }
      }

      // Combinações de variação
      await tx.delete(schema.productVariationCombinations).where(eq(schema.productVariationCombinations.productId, id));
      const combinations = asArray<Record<string, unknown>>(d.variationCombinations);
      const seenCombKeys = new Set<string>();
      for (let cIdx = 0; cIdx < combinations.length; cIdx += 1) {
        const c = asRecord(combinations[cIdx]);
        const combKey = asString(c.combinationKey ?? c.key, `comb-${cIdx}`);
        if (seenCombKeys.has(combKey)) continue;
        seenCombKeys.add(combKey);
        const selRaw = asRecord(c.selections);
        const selections = Object.fromEntries(Object.entries(selRaw).map(([k, v]) => [k, asString(v)]));
        await tx.insert(schema.productVariationCombinations).values({
          id: deterministicUuid("product_variation_combinations", `${id}:${combKey}`),
          productId: id,
          legacyCombinationId: asNullableString(c.id),
          combinationKey: combKey,
          label: asString(c.label, combKey),
          selections,
          stock: Math.max(0, asInteger(c.stock, 0)),
          reservedStock: Math.max(0, asInteger(c.reservedStock, 0)),
          active: asBoolean(c.active, true),
          sku: asNullableString(c.sku),
        });
        addChildCount(result, "product_variation_combinations");
      }

      // Faixas de atacado
      await tx.delete(schema.productWholesaleTiers).where(eq(schema.productWholesaleTiers.productId, id));
      const tiers = asArray<Record<string, unknown>>(d.wholesaleTiers ?? d.priceTiers);
      for (let tIdx = 0; tIdx < tiers.length; tIdx += 1) {
        const t = asRecord(tiers[tIdx]);
        const minQty = Math.max(1, asInteger(t.minQty ?? t.minQuantity, 1));
        await tx.insert(schema.productWholesaleTiers).values({
          id: deterministicUuid("product_wholesale_tiers", `${id}:${tIdx}:${minQty}`),
          productId: id,
          legacyTierId: asNullableString(t.id),
          minQty,
          maxQty: t.maxQty ? asInteger(t.maxQty) : null,
          unitPrice: toMoney(Math.max(0, asFiniteNumber(t.unitPrice ?? t.price) ?? 0)),
          productionDays: t.productionDays ? asInteger(t.productionDays) : null,
        });
        addChildCount(result, "product_wholesale_tiers");
      }

      // Adicionais disponíveis
      await tx.delete(schema.productAvailableAddons).where(eq(schema.productAvailableAddons.productId, id));
      const addonRefs = asArray<unknown>(d.availableAddonIds ?? d.availableAddons);
      const seenAddons = new Set<string>();
      for (let aIdx = 0; aIdx < addonRefs.length; aIdx += 1) {
        const ref = addonRefs[aIdx];
        const legacyAddonId = typeof ref === "string" ? ref : asNullableString(asRecord(ref).addonId ?? asRecord(ref).id);
        const addonId = ctx.getMappedId("addons", legacyAddonId);
        if (!addonId || seenAddons.has(addonId)) continue;
        seenAddons.add(addonId);
        await tx.insert(schema.productAvailableAddons).values({
          productId: id,
          addonId,
          displayOrder: aIdx,
        });
        addChildCount(result, "product_available_addons");
      }

      // Receita BOM (insumos/componentes)
      await tx.delete(schema.productRecipeInsumos).where(eq(schema.productRecipeInsumos.productId, id));
      const recipeItems = asArray<Record<string, unknown>>(d.recipeInsumos ?? d.recipe ?? d.bom);
      const seenInsumos = new Set<string>();
      for (let rIdx = 0; rIdx < recipeItems.length; rIdx += 1) {
        const r = asRecord(recipeItems[rIdx]);
        const insumoId = ctx.resolveInsumoOrComponentId(asNullableString(r.insumoId ?? r.componentId ?? r.id));
        const qty = asFiniteNumber(r.quantity ?? r.qty);
        if (!insumoId || !qty || qty <= 0 || seenInsumos.has(insumoId)) continue;
        seenInsumos.add(insumoId);
        const unit = ctx.ensureUnitCode(r.unit, "unid", {
          collection: "products",
          docId: doc.record.id,
          path: doc.record.path,
          original: r,
        }).unitCode;
        await tx.insert(schema.productRecipeInsumos).values({
          id: deterministicUuid("product_recipe_insumos", `${id}:${insumoId}`),
          productId: id,
          insumoId,
          quantity: toCost6(qty),
          unit,
          displayOrder: rIdx,
        });
        addChildCount(result, "product_recipe_insumos");
      }

      // Equipamentos vinculados
      await tx.delete(schema.productEquipments).where(eq(schema.productEquipments.productId, id));
      const eqItems = asArray<Record<string, unknown>>(d.equipments ?? d.productEquipments);
      const seenEq = new Set<string>();
      for (const rawEq of eqItems) {
        const e = asRecord(rawEq);
        const equipmentId = ctx.getMappedId("equipamentos", asNullableString(e.equipmentId ?? e.id));
        if (!equipmentId || seenEq.has(equipmentId)) continue;
        seenEq.add(equipmentId);
        const rawMode = asString(e.usageMode, "per_unit").toLowerCase();
        await tx.insert(schema.productEquipments).values({
          id: deterministicUuid("product_equipments", `${id}:${equipmentId}`),
          productId: id,
          equipmentId,
          usageQuantity: toCost6(Math.max(0, asFiniteNumber(e.usageQuantity ?? e.quantity) ?? 0)),
          usageUnit: VALID_EQUIPMENT_UNITS.has(asString(e.usageUnit, "minutos"))
            ? asString(e.usageUnit, "minutos")
            : "minutos",
          usageMode: rawMode === "per_batch" ? "per_batch" : "per_unit",
          batchSize: Math.max(1, asInteger(e.batchSize, 1)),
        });
        addChildCount(result, "product_equipments");
      }
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "products",
      firebaseDocId: doc.record.id,
      postgresTable: "products",
      postgresRecordId: id,
      companyId,
      legacyCode: asNullableString(d.code),
    });
    result.imported += 1;
  }

  // Passo 2: popular product_kit_items após todos os produtos existirem
  if (!ctx.dryRun) {
    for (const doc of docs) {
      const kitProductId = ctx.getMappedId("products", doc.record.id);
      if (!kitProductId) continue;
      const kitItems = asArray<Record<string, unknown>>(doc.data.kitItems);
      if (kitItems.length === 0) continue;

      await tx.delete(schema.productKitItems).where(eq(schema.productKitItems.kitProductId, kitProductId));
      for (let kIdx = 0; kIdx < kitItems.length; kIdx += 1) {
        const ki = asRecord(kitItems[kIdx]);
        const rawKind = asString(ki.componentKind ?? ki.kind, "product").toLowerCase();
        const componentKind =
          rawKind === "insumo" || rawKind === "addon" || rawKind === "product" ? rawKind : "product";
        const targetLegacyId = asString(ki.targetLegacyId ?? ki.productId ?? ki.addonId ?? ki.insumoId ?? ki.id, `item-${kIdx}`);
        const targetProductId = componentKind === "product" ? ctx.getMappedId("products", targetLegacyId) : null;
        const targetAddonId = componentKind === "addon" ? ctx.getMappedId("addons", targetLegacyId) : null;
        const qty = Math.max(0.001, asFiniteNumber(ki.quantity ?? ki.qty) ?? 1);

        await tx.insert(schema.productKitItems).values({
          id: deterministicUuid("product_kit_items", `${kitProductId}:${kIdx}:${targetLegacyId}`),
          kitProductId,
          componentKind,
          targetProductId,
          targetAddonId,
          targetLegacyId,
          quantity: toQty3(qty),
          isOptional: asBoolean(ki.isOptional, false),
          displayOrder: kIdx,
        });
        addChildCount(result, "product_kit_items");
      }
    }
  }

  return result;
}

export async function migrateProductCollections(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("product_collections");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "product_collections",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("product_collections", doc.record.id);
    const name = asString(d.name, doc.record.id);
    const slug = asString(d.slug, normalizeSlug(name));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.productCollections)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          name,
          slug,
          description: asNullableString(d.description),
          coverImage: asNullableString(d.coverImage),
          bannerImage: asNullableString(d.bannerImage),
          active: asBoolean(d.active, true),
          displayOrder: asInteger(d.displayOrder, 0),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.productCollections.legacyFirebaseId,
          set: { companyId, name, slug, active: asBoolean(d.active, true), updatedAt },
        });

      await tx.delete(schema.productCollectionItems).where(eq(schema.productCollectionItems.collectionId, id));
      const prodIds = asArray<unknown>(d.productIds ?? d.products);
      const seen = new Set<string>();
      for (let i = 0; i < prodIds.length; i += 1) {
        const ref = prodIds[i];
        const legacyPid = typeof ref === "string" ? ref : asNullableString(asRecord(ref).productId ?? asRecord(ref).id);
        const productId = ctx.getMappedId("products", legacyPid);
        if (!productId || seen.has(productId)) continue;
        seen.add(productId);
        await tx.insert(schema.productCollectionItems).values({
          collectionId: id,
          productId,
          displayOrder: i,
        });
        addChildCount(result, "product_collection_items");
      }
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "product_collections",
      firebaseDocId: doc.record.id,
      postgresTable: "product_collections",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateCampaignsCollection(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext,
  sourceCollection: "campaigns" | "product_campaigns"
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs(sourceCollection);
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: sourceCollection,
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const legacyUniqueKey = sourceCollection === "product_campaigns" ? `pc:${doc.record.id}` : doc.record.id;
    const id = deterministicUuid("campaigns", legacyUniqueKey);
    const highlightProductId = ctx.getMappedId("products", asNullableString(d.highlightProductId));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.campaigns)
        .values({
          id,
          legacyFirebaseId: legacyUniqueKey,
          companyId,
          internalName: asNullableString(d.internalName ?? d.name),
          title: asString(d.title ?? d.name, doc.record.id),
          subtitle: asNullableString(d.subtitle),
          description: asNullableString(d.description),
          campaignType: asString(d.campaignType ?? d.type, sourceCollection === "product_campaigns" ? "product_highlight" : "banner"),
          active: asBoolean(d.active, true),
          startDate: toDateStr(d.startDate),
          endDate: toDateStr(d.endDate),
          priority: asInteger(d.priority, 0),
          targetPages: asArray<string>(d.targetPages).map((p) => asString(p)),
          highlightProductId,
          imageUrl: asNullableString(d.imageUrl ?? d.bannerUrl),
          mobileImageUrl: asNullableString(d.mobileImageUrl),
          colorTheme: asNullableString(d.colorTheme ?? d.themeColor),
          linkUrl: asNullableString(d.linkUrl),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.campaigns.legacyFirebaseId,
          set: {
            companyId,
            title: asString(d.title ?? d.name, doc.record.id),
            active: asBoolean(d.active, true),
            updatedAt,
          },
        });

      await tx.delete(schema.campaignProducts).where(eq(schema.campaignProducts.campaignId, id));
      const prodIds = asArray<unknown>(d.productIds ?? d.products);
      const seen = new Set<string>();
      for (let i = 0; i < prodIds.length; i += 1) {
        const ref = prodIds[i];
        const legacyPid = typeof ref === "string" ? ref : asNullableString(asRecord(ref).productId ?? asRecord(ref).id);
        const productId = ctx.getMappedId("products", legacyPid);
        if (!productId || seen.has(productId)) continue;
        seen.add(productId);
        await tx.insert(schema.campaignProducts).values({
          campaignId: id,
          productId,
          displayOrder: i,
        });
        addChildCount(result, "campaign_products");
      }
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: sourceCollection,
      firebaseDocId: doc.record.id,
      postgresTable: "campaigns",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migratePromotionalCampaigns(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("promotional_campaigns");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const id = deterministicUuid("promotional_campaigns", doc.record.id);
    const name = asString(d.name ?? d.title, doc.record.id);
    const slug = asString(d.slug, normalizeSlug(name) || doc.record.id);
    const exclusiveProductId = ctx.getMappedId("products", asNullableString(d.exclusiveProductId));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.promotionalCampaigns)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          slug,
          name,
          description: asString(d.description, ""),
          marketingPhrase: asNullableString(d.marketingPhrase),
          active: asBoolean(d.active, true),
          startDate: toDateStr(d.startDate),
          endDate: toDateStr(d.endDate),
          bannerUrl: asNullableString(d.bannerUrl),
          bannerMobileUrl: asNullableString(d.bannerMobileUrl),
          themeColor: asNullableString(d.themeColor),
          exclusiveProductId,
          editionYear: d.editionYear ? asInteger(d.editionYear) : null,
          priority: asInteger(d.priority, 0),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.promotionalCampaigns.legacyFirebaseId,
          set: { name, slug, active: asBoolean(d.active, true), updatedAt },
        });

      await tx
        .delete(schema.promotionalCampaignProducts)
        .where(eq(schema.promotionalCampaignProducts.promotionalCampaignId, id));
      const prodIds = asArray<unknown>(d.productIds ?? d.products);
      const seen = new Set<string>();
      for (let i = 0; i < prodIds.length; i += 1) {
        const ref = prodIds[i];
        const legacyPid = typeof ref === "string" ? ref : asNullableString(asRecord(ref).productId ?? asRecord(ref).id);
        const productId = ctx.getMappedId("products", legacyPid);
        if (!productId || seen.has(productId)) continue;
        seen.add(productId);
        await tx.insert(schema.promotionalCampaignProducts).values({
          promotionalCampaignId: id,
          productId,
          displayOrder: i,
        });
        addChildCount(result, "promotional_campaign_products");
      }
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "promotional_campaigns",
      firebaseDocId: doc.record.id,
      postgresTable: "promotional_campaigns",
      postgresRecordId: id,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateCommemorativeDates(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("datas_comemorativas");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const id = deterministicUuid("commemorative_dates", doc.record.id);
    const day = Math.max(0, Math.min(31, asInteger(d.day, 1)));
    const month = Math.max(0, Math.min(12, asInteger(d.month, 1)));
    const exclusiveProductId = ctx.getMappedId("products", asNullableString(d.exclusiveProductId));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.commemorativeDates)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          name: asString(d.name, doc.record.id),
          description: asString(d.description, ""),
          category: asString(d.category, "comercial"),
          day,
          month,
          yearFixed: asBoolean(d.yearFixed, false),
          recurrent: asBoolean(d.recurrent, true),
          active: asBoolean(d.active, true),
          themeColor: asString(d.themeColor, "#0F2C59"),
          icon: asString(d.icon, ""),
          bannerUrl: asNullableString(d.bannerUrl),
          hashtags: asArray<string>(d.hashtags).map((h) => asString(h)),
          marketingPhrase: asString(d.marketingPhrase, ""),
          priority: asInteger(d.priority, 0),
          exclusiveProductId,
          editionYear: d.editionYear ? asInteger(d.editionYear) : null,
          isNational: asBoolean(d.isNational, true),
          scope: asString(d.scope, "nacional"),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.commemorativeDates.legacyFirebaseId,
          set: {
            name: asString(d.name, doc.record.id),
            day,
            month,
            active: asBoolean(d.active, true),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "datas_comemorativas",
      firebaseDocId: doc.record.id,
      postgresTable: "commemorative_dates",
      postgresRecordId: id,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateCoupons(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("coupons");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "coupons",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const code = asString(d.code, doc.record.id).trim().toUpperCase();
    const rawType = asString(d.discountType ?? d.type, "percentage").toLowerCase();
    const discountType = rawType === "fixed" ? "fixed" : "percentage";
    const discountVal = asFiniteNumber(d.discountValue ?? d.value) ?? 0;
    if (discountVal < 0) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "invalid_value",
        collection: "coupons",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Cupom com valor de desconto negativo (${discountVal}).`,
        resolution: "Quarentenado no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const id = deterministicUuid("coupons", doc.record.id);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.coupons)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          name: asString(d.name, code),
          code,
          description: asNullableString(d.description),
          discountType,
          discountValue: toMoney(discountVal),
          minOrderValue: toNullableMoney(d.minOrderValue),
          startDate: toDateStr(d.startDate),
          endDate: toDateStr(d.endDate),
          maxUses: d.maxUses ? asInteger(d.maxUses) : null,
          usesCount: Math.max(0, asInteger(d.usesCount, 0)),
          limitPerClient: d.limitPerClient ? asInteger(d.limitPerClient) : null,
          status: asString(d.status, "active"),
          scope: asString(d.scope, "all"),
          scopeConfig: d.scopeConfig ? asRecord(d.scopeConfig) : null,
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.coupons.code,
          set: {
            legacyFirebaseId: doc.record.id,
            discountType,
            discountValue: toMoney(discountVal),
            usesCount: Math.max(0, asInteger(d.usesCount, 0)),
            status: asString(d.status, "active"),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "coupons",
      firebaseDocId: doc.record.id,
      postgresTable: "coupons",
      postgresRecordId: id,
      companyId,
      legacyCode: code,
    });
    result.imported += 1;
  }

  return result;
}

export async function migratePrizes(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("prizes");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "prizes",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("prizes", doc.record.id);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.prizes)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          name: asString(d.name ?? d.label, doc.record.id),
          description: asNullableString(d.description),
          weight: Math.max(1, asInteger(d.weight, 1)),
          active: asBoolean(d.active, true),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.prizes.legacyFirebaseId,
          set: {
            companyId,
            name: asString(d.name ?? d.label, doc.record.id),
            weight: Math.max(1, asInteger(d.weight, 1)),
            active: asBoolean(d.active, true),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "prizes",
      firebaseDocId: doc.record.id,
      postgresTable: "prizes",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateCustomers(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("customers");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "customers",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const name = asString(d.name ?? d.tradeName ?? d.legalName, "").trim();
    if (!name) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "incomplete_required_field",
        collection: "customers",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: "Cliente sem nome/razão social obrigatório.",
        resolution: "Quarentenado no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const id = deterministicUuid("customers", doc.record.id);
    const cpfCnpj = normalizeDigits(d.cpfCnpj ?? d.cpf ?? d.cnpj);
    const rawPersonType = asString(d.personType ?? d.type, "").toUpperCase();
    const personType =
      rawPersonType === "PJ" || (!rawPersonType && cpfCnpj && cpfCnpj.length === 14) ? "PJ" : "PF";

    const department = asNullableString(d.department ?? d.departamento);
    let departmentKey =
      personType === "PJ"
        ? normalizeDepartmentKey(d.departmentKey ?? department) ?? "matriz"
        : normalizeDepartmentKey(d.departmentKey ?? department);

    // Garantir isolamento PJ com CNPJ compartilhado e detectar colisão duplicada sem departamento distinto
    if (personType === "PJ" && cpfCnpj && departmentKey) {
      const pairKey = `${cpfCnpj}::${departmentKey}`;
      const existingOwner = ctx.pjCnpjDeptClaimed.get(pairKey);
      if (existingOwner && existingOwner !== id) {
        const disambiguatedKey = `${departmentKey}_${doc.record.id.slice(0, 8).toLowerCase()}`;
        ctx.recordInconsistency({
          severity: "warning",
          category: "duplicate_conflict",
          collection: "customers",
          firebaseDocId: doc.record.id,
          firebasePath: doc.record.path,
          reason: `Conflito de departamento PJ duplicado para CNPJ compartilhado (${cpfCnpj}, departmentKey="${departmentKey}").`,
          resolution: `Cadastro preservado com department_key desambiguado ("${disambiguatedKey}") para não perder histórico e manter isolamento.`,
          originalDocument: d,
        });
        departmentKey = disambiguatedKey;
        result.warnings += 1;
      }
      ctx.pjCnpjDeptClaimed.set(`${cpfCnpj}::${departmentKey}`, id);
    }

    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);
    const totalSpent = Math.max(0, asFiniteNumber(d.totalSpent) ?? 0);
    const pendingBalance = Math.max(0, asFiniteNumber(d.pendingBalance) ?? 0);
    const ordersCount = Math.max(0, asInteger(d.ordersCount, 0));

    if (!ctx.dryRun) {
      await tx
        .insert(schema.customers)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          code: asString(d.code, `CLI-${doc.record.id.slice(0, 8)}`),
          companyId,
          authUid: asNullableString(d.authUid ?? d.uid),
          personType,
          name,
          legalName: asNullableString(d.legalName ?? d.razaoSocial),
          tradeName: asNullableString(d.tradeName ?? d.nomeFantasia),
          cpfCnpj,
          department,
          departmentKey,
          parentCnpj: normalizeDigits(d.parentCnpj ?? (personType === "PJ" ? cpfCnpj : null)),
          responsibleName: asNullableString(d.responsibleName ?? d.responsavel),
          contactLegacy: asNullableString(d.contact ?? d.contactLegacy),
          phone: asNullableString(d.phone ?? d.whatsapp),
          email: normalizeEmail(d.email),
          birthDate: toDateStr(d.birthDate),
          status: asString(d.status, "Ativo"),
          avatarUrl: asNullableString(d.avatarUrl),
          totalSpent: toMoney(totalSpent),
          ordersCount,
          pendingBalance: toMoney(pendingBalance),
          lastPurchaseAt: toNullablePgDate(d.lastPurchaseAt),
          notes: asNullableString(d.notes),
          legacyAddressSnapshot: d.address ? asRecord(d.address) : null,
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.customers.legacyFirebaseId,
          set: {
            companyId,
            authUid: asNullableString(d.authUid ?? d.uid),
            personType,
            name,
            legalName: asNullableString(d.legalName ?? d.razaoSocial),
            tradeName: asNullableString(d.tradeName ?? d.nomeFantasia),
            cpfCnpj,
            department,
            departmentKey,
            phone: asNullableString(d.phone ?? d.whatsapp),
            email: normalizeEmail(d.email),
            totalSpent: toMoney(totalSpent),
            ordersCount,
            pendingBalance: toMoney(pendingBalance),
            lastPurchaseAt: toNullablePgDate(d.lastPurchaseAt),
            updatedAt,
          },
        });

      // Contatos
      await tx.delete(schema.customerContacts).where(eq(schema.customerContacts.customerId, id));
      const contacts = asArray<Record<string, unknown>>(d.contacts);
      for (let i = 0; i < contacts.length; i += 1) {
        const c = asRecord(contacts[i]);
        const phone = asString(c.phone ?? c.whatsapp, "").trim();
        if (!phone) continue;
        await tx.insert(schema.customerContacts).values({
          id: deterministicUuid("customer_contacts", `${id}:${i}:${phone}`),
          customerId: id,
          legacyContactId: asNullableString(c.id),
          name: asNullableString(c.name),
          phone,
          email: normalizeEmail(c.email),
          contactType: asString(c.contactType ?? c.type, "Principal"),
          isMain: asBoolean(c.isMain, i === 0),
          createdAt,
        });
        addChildCount(result, "customer_contacts");
      }

      // Endereços
      await tx.delete(schema.customerAddresses).where(eq(schema.customerAddresses.customerId, id));
      const addresses = asArray<Record<string, unknown>>(d.addresses);
      for (let i = 0; i < addresses.length; i += 1) {
        const a = asRecord(addresses[i]);
        await tx.insert(schema.customerAddresses).values({
          id: deterministicUuid("customer_addresses", `${id}:${i}:${asString(a.id ?? a.zipCode)}`),
          customerId: id,
          legacyAddressId: asNullableString(a.id),
          alias: asNullableString(a.alias ?? a.label),
          zipCode: asString(a.zipCode ?? a.cep, ""),
          street: asString(a.street ?? a.logradouro, ""),
          number: asString(a.number ?? a.numero, "S/N"),
          complement: asNullableString(a.complement ?? a.complemento),
          neighborhood: asString(a.neighborhood ?? a.bairro, ""),
          city: asString(a.city ?? a.cidade, ""),
          state: asString(a.state ?? a.uf, ""),
          isMain: asBoolean(a.isMain, i === 0),
          createdAt,
        });
        addChildCount(result, "customer_addresses");
      }

      // Notas / interações CRM
      await tx.delete(schema.customerNotes).where(eq(schema.customerNotes.customerId, id));
      const notesList = asArray<Record<string, unknown>>(d.notesList ?? d.interactions);
      for (let i = 0; i < notesList.length; i += 1) {
        const n = asRecord(notesList[i]);
        const content = asString(n.content ?? n.text ?? n.note, "").trim();
        if (!content) continue;
        await tx.insert(schema.customerNotes).values({
          id: deterministicUuid("customer_notes", `${id}:${i}:${asString(n.id ?? content.slice(0, 20))}`),
          customerId: id,
          legacyNoteId: asNullableString(n.id),
          noteKind: asString(n.noteKind ?? n.kind, "internal"),
          actionType: asNullableString(n.actionType),
          authorUserId: asNullableString(n.authorUserId),
          authorName: asNullableString(n.authorName),
          content,
          recordedAt: toPgDate(n.recordedAt ?? n.createdAt, createdAt),
          createdAt: toPgDate(n.createdAt, createdAt),
        });
        addChildCount(result, "customer_notes");
      }

      // Favoritos
      await tx.delete(schema.customerFavorites).where(eq(schema.customerFavorites.customerId, id));
      const favorites = asArray<unknown>(d.favorites ?? d.favoriteProductIds);
      const seenFavs = new Set<string>();
      for (const fav of favorites) {
        const legacyPid = typeof fav === "string" ? fav : asNullableString(asRecord(fav).productId ?? asRecord(fav).id);
        const productId = ctx.getMappedId("products", legacyPid);
        if (!productId || seenFavs.has(productId)) continue;
        seenFavs.add(productId);
        await tx.insert(schema.customerFavorites).values({
          id: deterministicUuid("customer_favorites", `${id}:${productId}`),
          customerId: id,
          productId,
          createdAt,
        });
        addChildCount(result, "customer_favorites");
      }

      // Carrinho ativo salvo no documento do cliente
      const cartData = asRecord(d.cart);
      const cartItemsRaw = asArray<Record<string, unknown>>(cartData.items ?? d.cartItems);
      await tx.delete(schema.carts).where(eq(schema.carts.customerId, id));
      if (cartItemsRaw.length > 0) {
        const cartId = deterministicUuid("carts", `customer:${id}`);
        await tx.insert(schema.carts).values({
          id: cartId,
          customerId: id,
          sessionKey: asNullableString(cartData.sessionKey),
          companyId,
          status: asString(cartData.status, "active"),
          couponCode: asNullableString(cartData.couponCode),
          createdAt,
          updatedAt,
        });
        addChildCount(result, "carts");

        for (let ci = 0; ci < cartItemsRaw.length; ci += 1) {
          const item = asRecord(cartItemsRaw[ci]);
          const productId = ctx.getMappedId("products", asNullableString(item.productId));
          if (!productId) continue;
          await tx.insert(schema.cartItems).values({
            id: deterministicUuid("cart_items", `${cartId}:${ci}:${productId}`),
            cartId,
            productId,
            quantity: Math.max(1, asInteger(item.quantity, 1)),
            selectedVariations: item.selectedVariations ? asRecord(item.selectedVariations) : null,
            selectedAddons: item.selectedAddons ? asArray<Record<string, unknown>>(item.selectedAddons) : null,
            personalizations: item.personalizations ? asRecord(item.personalizations) : null,
            unitPriceSnapshot: toMoney(Math.max(0, asFiniteNumber(item.unitPrice ?? item.price) ?? 0)),
            createdAt,
            updatedAt,
          });
          addChildCount(result, "cart_items");
        }
      }
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "customers",
      firebaseDocId: doc.record.id,
      postgresTable: "customers",
      postgresRecordId: id,
      companyId,
      legacyCode: asNullableString(d.code),
      metadata: { personType, departmentKey },
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateMemories(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("memories");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const customerId = ctx.getMappedId("customers", asNullableString(d.customerId));
    if (!customerId) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "missing_reference",
        collection: "memories",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Memória referencia customerId ausente ("${asString(d.customerId)}").`,
        resolution: "Quarentenada no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const id = deterministicUuid("customer_memories", doc.record.id);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.customerMemories)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          customerId,
          customerEmailSnapshot: normalizeEmail(d.customerEmail ?? d.customerEmailSnapshot),
          customerNameSnapshot: asNullableString(d.customerName ?? d.customerNameSnapshot),
          personName: asString(d.personName, "Homenageado"),
          eventDate: toDateStr(d.eventDate) ?? asString(d.eventDate, "01-01"),
          eventType: asString(d.eventType, "aniversario"),
          notes: asNullableString(d.notes),
          giftPreferences: asNullableString(d.giftPreferences),
          themeOrColors: asNullableString(d.themeOrColors),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.customerMemories.legacyFirebaseId,
          set: {
            personName: asString(d.personName, "Homenageado"),
            eventDate: toDateStr(d.eventDate) ?? asString(d.eventDate, "01-01"),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "memories",
      firebaseDocId: doc.record.id,
      postgresTable: "customer_memories",
      postgresRecordId: id,
    });
    result.imported += 1;
  }

  return result;
}

export async function migratePendingOwnershipChallenges(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("pending_ownership_challenges");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "pending_ownership_challenges",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("pending_ownership_challenges", doc.record.id);
    const customerId = ctx.getMappedId("customers", asNullableString(d.customerId));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const expiresAt = toPgDate(d.expiresAt, new Date(createdAt.getTime() + 15 * 60 * 1000));

    if (!ctx.dryRun) {
      await tx
        .insert(schema.pendingOwnershipChallenges)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          customerId,
          channel: asString(d.channel, "email"),
          codeHash: asString(d.codeHash, `legacy-hash-${doc.record.id}`),
          status: asString(d.status, "pending"),
          attemptsCount: Math.max(0, asInteger(d.attemptsCount, 0)),
          expiresAt,
          verifiedAt: toNullablePgDate(d.verifiedAt),
          createdAt,
        })
        .onConflictDoUpdate({
          target: schema.pendingOwnershipChallenges.legacyFirebaseId,
          set: {
            status: asString(d.status, "pending"),
            attemptsCount: Math.max(0, asInteger(d.attemptsCount, 0)),
            verifiedAt: toNullablePgDate(d.verifiedAt),
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "pending_ownership_challenges",
      firebaseDocId: doc.record.id,
      postgresTable: "pending_ownership_challenges",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}
