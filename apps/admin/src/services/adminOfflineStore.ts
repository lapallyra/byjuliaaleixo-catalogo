import {
  PBKDF2_ITERATIONS,
  PBKDF2_ITERATIONS_LEGACY,
  computeUserScopeHash,
  createPinKeyMaterial,
  decryptJsonPayload,
  deriveAesKeyFromSecret,
  encryptJsonPayload,
  generateDeviceKeyMaterial,
  generateRandomId,
  verifyAndDerivePinKey,
  type EncryptedEnvelope,
  type PinVerifierRecord,
} from "./adminOfflineCrypto";
import {
  OFFLINE_GRANT_TTL_MS,
  maskEmailForOffline,
  type OfflineAuthGrant,
  type OfflineDraftOrder,
  type OfflineQueueItem,
  type OfflineSnapshotKind,
} from "./adminOfflineTypes";
import {
  createVaultTransferBundle,
  decryptVaultTransferBundle,
  type EncryptedVaultTransferPackage,
} from "./adminOfflineVaultTransfer";

const DB_NAME = "madrinha_admin_offline_v1";
const DB_VERSION = 1;

const STORE_DEVICE = "device_meta";
const STORE_GRANTS = "auth_grants";
const STORE_SNAPSHOTS = "snapshots";
const STORE_DRAFTS = "draft_orders";
const STORE_QUEUE = "sync_queue";

const SNAPSHOT_KINDS: OfflineSnapshotKind[] = ["clients", "products", "orders", "insumos"];

interface DeviceMetaRecord {
  key: "device";
  deviceId: string;
  ephemeralWrapSalt: string;
  createdAt: string;
}

interface StoredGrantRecord extends OfflineAuthGrant {
  key: string; // userScope
  pinRecord?: PinVerifierRecord;
  sessionSalt?: string;
  sessionIterations?: number;
}

interface EncryptedRecordRow {
  key: string; // `${userScope}::${deviceId}::${entityKey}`
  userScope: string;
  deviceId: string;
  kind?: string;
  updatedAt: string;
  env: EncryptedEnvelope;
}

// Memory-only active AES keys keyed by userScope (never written to localStorage/IndexedDB)
const activeKeysByScope = new Map<string, CryptoKey>();

function toPublicGrant(record: StoredGrantRecord): OfflineAuthGrant {
  const {
    pinRecord,
    sessionSalt: _s,
    sessionIterations,
    key: _k,
    ...publicGrant
  } = record;
  const iterations = pinRecord
    ? pinRecord.iterations || PBKDF2_ITERATIONS_LEGACY
    : sessionIterations || (publicGrant.pbkdf2Iterations ?? PBKDF2_ITERATIONS_LEGACY);
  return {
    ...publicGrant,
    hasPin: Boolean(pinRecord),
    authMethod: pinRecord ? "passphrase" : "session_auto",
    pbkdf2Iterations: iterations,
  };
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB não disponível neste navegador."));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_DEVICE)) {
        db.createObjectStore(STORE_DEVICE, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(STORE_GRANTS)) {
        db.createObjectStore(STORE_GRANTS, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        db.createObjectStore(STORE_SNAPSHOTS, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
        const drafts = db.createObjectStore(STORE_DRAFTS, { keyPath: "key" });
        drafts.createIndex("userScope", "userScope", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        const queue = db.createObjectStore(STORE_QUEUE, { keyPath: "key" });
        queue.createIndex("userScope", "userScope", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Falha ao abrir IndexedDB offline."));
  });
}

function idbGet<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

function idbPut<T>(db: IDBDatabase, storeName: string, value: T): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const req = tx.objectStore(storeName).put(value);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function idbDelete(db: IDBDatabase, storeName: string, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const req = tx.objectStore(storeName).delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function idbGetAllByScope<T extends { userScope: string }>(
  db: IDBDatabase,
  storeName: string,
  userScope: string
): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    const req = store.indexNames.contains("userScope")
      ? store.index("userScope").getAll(userScope)
      : store.getAll();
    req.onsuccess = () => {
      const rows = (req.result as T[]) || [];
      resolve(rows.filter((r) => r.userScope === userScope));
    };
    req.onerror = () => reject(req.error);
  });
}

async function prepareReencryptedRows(
  db: IDBDatabase,
  userScope: string,
  deviceId: string,
  oldKey: CryptoKey,
  newKey: CryptoKey
): Promise<{
  snapshots: EncryptedRecordRow[];
  drafts: EncryptedRecordRow[];
  queue: EncryptedRecordRow[];
  failedCount: number;
}> {
  const snapshots: EncryptedRecordRow[] = [];
  const drafts: EncryptedRecordRow[] = [];
  const queue: EncryptedRecordRow[] = [];
  let failedCount = 0;

  for (const kind of SNAPSHOT_KINDS) {
    const snapKey = `${userScope}::${deviceId}::${kind}`;
    const row = await idbGet<EncryptedRecordRow>(db, STORE_SNAPSHOTS, snapKey);
    if (row && row.userScope === userScope && row.deviceId === deviceId) {
      try {
        const plain = await decryptJsonPayload<any>(oldKey, row.env);
        const env = await encryptJsonPayload(newKey, plain);
        snapshots.push({ ...row, env });
      } catch {
        failedCount += 1;
      }
    }
  }

  const draftRows = await idbGetAllByScope<EncryptedRecordRow>(db, STORE_DRAFTS, userScope);
  for (const row of draftRows) {
    if (row.deviceId !== deviceId) continue;
    try {
      const plain = await decryptJsonPayload<any>(oldKey, row.env);
      const env = await encryptJsonPayload(newKey, plain);
      drafts.push({ ...row, env });
    } catch {
      failedCount += 1;
    }
  }

  const queueRows = await idbGetAllByScope<EncryptedRecordRow>(db, STORE_QUEUE, userScope);
  for (const row of queueRows) {
    if (row.deviceId !== deviceId) continue;
    try {
      const plain = await decryptJsonPayload<any>(oldKey, row.env);
      const env = await encryptJsonPayload(newKey, plain);
      queue.push({ ...row, env });
    } catch {
      failedCount += 1;
    }
  }

  return { snapshots, drafts, queue, failedCount };
}

function commitAtomicReencryption(
  db: IDBDatabase,
  grantRecord: StoredGrantRecord,
  prepared: {
    snapshots: EncryptedRecordRow[];
    drafts: EncryptedRecordRow[];
    queue: EncryptedRecordRow[];
  }
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      [STORE_GRANTS, STORE_SNAPSHOTS, STORE_DRAFTS, STORE_QUEUE],
      "readwrite"
    );
    const grantsStore = tx.objectStore(STORE_GRANTS);
    const snapshotsStore = tx.objectStore(STORE_SNAPSHOTS);
    const draftsStore = tx.objectStore(STORE_DRAFTS);
    const queueStore = tx.objectStore(STORE_QUEUE);

    for (const row of prepared.snapshots) snapshotsStore.put(row);
    for (const row of prepared.drafts) draftsStore.put(row);
    for (const row of prepared.queue) queueStore.put(row);
    grantsStore.put(grantRecord);

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Falha na migração atômica do cofre offline."));
    tx.onabort = () => reject(tx.error || new Error("Migração do cofre offline cancelada com segurança."));
  });
}

export async function getOrCreateDeviceId(): Promise<{ deviceId: string; ephemeralWrapSalt: string }> {
  const db = await openOfflineDb();
  try {
    const existing = await idbGet<DeviceMetaRecord>(db, STORE_DEVICE, "device");
    if (existing?.deviceId && existing?.ephemeralWrapSalt) {
      return { deviceId: existing.deviceId, ephemeralWrapSalt: existing.ephemeralWrapSalt };
    }
    const created: DeviceMetaRecord = {
      key: "device",
      deviceId: generateRandomId("dev"),
      ephemeralWrapSalt: await generateDeviceKeyMaterial(),
      createdAt: new Date().toISOString(),
    };
    await idbPut(db, STORE_DEVICE, created);
    return { deviceId: created.deviceId, ephemeralWrapSalt: created.ephemeralWrapSalt };
  } finally {
    db.close();
  }
}

export async function resolveUserScope(userId: string): Promise<string> {
  return computeUserScopeHash(userId);
}

export async function resolveUserScopeWithLegacyFallback(
  primaryUserId: string,
  legacyUserIds: string[] = []
): Promise<string> {
  const primaryScope = await computeUserScopeHash(primaryUserId);
  if (legacyUserIds.length === 0 || typeof indexedDB === "undefined") {
    return primaryScope;
  }

  try {
    const db = await openOfflineDb();
    try {
      const existingPrimary = await idbGet<StoredGrantRecord>(db, STORE_GRANTS, primaryScope);
      if (existingPrimary) return primaryScope;

      for (const legacyId of legacyUserIds) {
        if (!legacyId) continue;
        const legacyScope = await computeUserScopeHash(legacyId);
        const existingLegacy = await idbGet<StoredGrantRecord>(db, STORE_GRANTS, legacyScope);
        if (existingLegacy) {
          return legacyScope;
        }
      }
    } finally {
      db.close();
    }
  } catch {
    // Fallback to primary scope if IndexedDB probe fails
  }

  return primaryScope;
}

export function isOfflineGrantValid(grant?: OfflineAuthGrant | null, nowMs = Date.now()): boolean {
  if (!grant?.expiresAt) return false;
  const expMs = Date.parse(grant.expiresAt);
  return Number.isFinite(expMs) && expMs > nowMs;
}

export function hasUnlockedOfflineKey(userScope: string): boolean {
  return activeKeysByScope.has(userScope);
}

export function lockOfflineKey(userScope?: string): void {
  if (userScope) {
    activeKeysByScope.delete(userScope);
  } else {
    activeKeysByScope.clear();
  }
}

export async function authorizeOnlineOfflineGrant({
  userId,
  email,
  displayName,
  role,
}: {
  userId: string;
  email?: string | null;
  displayName?: string | null;
  role?: string | null;
}): Promise<{ grant: OfflineAuthGrant; userScope: string; deviceId: string }> {
  const userScope = await resolveUserScope(userId);
  const { deviceId, ephemeralWrapSalt } = await getOrCreateDeviceId();
  const db = await openOfflineDb();
  try {
    const existing = await idbGet<StoredGrantRecord>(db, STORE_GRANTS, userScope);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + OFFLINE_GRANT_TTL_MS).toISOString();
    const hadSessionSalt = Boolean(existing?.sessionSalt);
    const existingSessionSalt = existing?.sessionSalt || (await generateDeviceKeyMaterial());
    const existingSessionIter = existing?.sessionIterations || (hadSessionSalt ? PBKDF2_ITERATIONS_LEGACY : PBKDF2_ITERATIONS);

    let grant: StoredGrantRecord = {
      key: userScope,
      userScope,
      userEmailMasked: maskEmailForOffline(email || existing?.userEmailMasked || ""),
      displayName: String(displayName || existing?.displayName || "Administrador"),
      role: String(role || existing?.role || "ADMINISTRADOR"),
      deviceId,
      authorizedAt: now.toISOString(),
      expiresAt,
      hasPin: Boolean(existing?.pinRecord),
      authMethod: existing?.pinRecord ? "passphrase" : "session_auto",
      pbkdf2Iterations: existing?.pinRecord
        ? existing.pinRecord.iterations || PBKDF2_ITERATIONS_LEGACY
        : existingSessionIter,
      migratedFromLegacyAt: existing?.migratedFromLegacyAt,
      pinRecord: existing?.pinRecord,
      sessionSalt: existingSessionSalt,
      sessionIterations: existingSessionIter,
      lastSyncedAt: existing?.lastSyncedAt,
    };

    // If user hasn't configured a custom passphrase yet:
    // - Derive session-bound AES key
    // - Auto-migrate legacy 100k session vault to 600k preserving all snapshots/drafts/queue
    if (!grant.pinRecord) {
      if (hadSessionSalt && existingSessionIter < PBKDF2_ITERATIONS) {
        const legacyDerived = await deriveAesKeyFromSecret(
          `${userScope}::${deviceId}::${ephemeralWrapSalt}`,
          existingSessionSalt,
          existingSessionIter
        );
        const newSalt = await generateDeviceKeyMaterial();
        const nextDerived = await deriveAesKeyFromSecret(
          `${userScope}::${deviceId}::${ephemeralWrapSalt}`,
          newSalt,
          PBKDF2_ITERATIONS
        );
        const prepared = await prepareReencryptedRows(
          db,
          userScope,
          deviceId,
          legacyDerived.key,
          nextDerived.key
        );
        if (prepared.failedCount === 0) {
          grant = {
            ...grant,
            sessionSalt: newSalt,
            sessionIterations: PBKDF2_ITERATIONS,
            pbkdf2Iterations: PBKDF2_ITERATIONS,
            migratedFromLegacyAt: now.toISOString(),
          };
          await commitAtomicReencryption(db, grant, prepared);
          activeKeysByScope.set(userScope, nextDerived.key);
          return { grant: toPublicGrant(grant), userScope, deviceId };
        }
        // Fallback: preserve legacy key without losing existing rows
        await idbPut(db, STORE_GRANTS, grant);
        activeKeysByScope.set(userScope, legacyDerived.key);
        return { grant: toPublicGrant(grant), userScope, deviceId };
      }

      if (!activeKeysByScope.has(userScope)) {
        const derived = await deriveAesKeyFromSecret(
          `${userScope}::${deviceId}::${ephemeralWrapSalt}`,
          grant.sessionSalt!,
          grant.sessionIterations || PBKDF2_ITERATIONS
        );
        activeKeysByScope.set(userScope, derived.key);
      }
    }

    await idbPut(db, STORE_GRANTS, grant);
    return { grant: toPublicGrant(grant), userScope, deviceId };
  } finally {
    db.close();
  }
}

export async function getOfflineGrant(userScope: string): Promise<OfflineAuthGrant | null> {
  const db = await openOfflineDb();
  try {
    const existing = await idbGet<StoredGrantRecord>(db, STORE_GRANTS, userScope);
    if (!existing) return null;
    return toPublicGrant(existing);
  } finally {
    db.close();
  }
}

export async function getLatestValidOfflineGrant(): Promise<OfflineAuthGrant | null> {
  const db = await openOfflineDb();
  try {
    const { deviceId } = await getOrCreateDeviceId();
    const tx = db.transaction(STORE_GRANTS, "readonly");
    const all = await new Promise<StoredGrantRecord[]>((resolve, reject) => {
      const req = tx.objectStore(STORE_GRANTS).getAll();
      req.onsuccess = () => resolve((req.result as StoredGrantRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    const valid = all
      .filter((g) => g.deviceId === deviceId && isOfflineGrantValid(g))
      .sort((a, b) => Date.parse(b.authorizedAt) - Date.parse(a.authorizedAt));
    if (valid.length === 0) return null;
    return toPublicGrant(valid[0]);
  } finally {
    db.close();
  }
}

export async function unlockOfflineGrantWithoutPin(userScope: string): Promise<boolean> {
  const db = await openOfflineDb();
  try {
    const existing = await idbGet<StoredGrantRecord>(db, STORE_GRANTS, userScope);
    if (!existing || !isOfflineGrantValid(existing) || existing.pinRecord) {
      return false;
    }
    const { deviceId, ephemeralWrapSalt } = await getOrCreateDeviceId();
    if (existing.deviceId !== deviceId || !existing.sessionSalt) return false;

    const currentIter = existing.sessionIterations || PBKDF2_ITERATIONS_LEGACY;
    const derived = await deriveAesKeyFromSecret(
      `${userScope}::${deviceId}::${ephemeralWrapSalt}`,
      existing.sessionSalt,
      currentIter
    );

    // Safe automatic migration from legacy 100k to 600k iterations preserving pending drafts
    if (currentIter < PBKDF2_ITERATIONS) {
      const newSalt = await generateDeviceKeyMaterial();
      const nextDerived = await deriveAesKeyFromSecret(
        `${userScope}::${deviceId}::${ephemeralWrapSalt}`,
        newSalt,
        PBKDF2_ITERATIONS
      );
      const prepared = await prepareReencryptedRows(
        db,
        userScope,
        deviceId,
        derived.key,
        nextDerived.key
      );
      if (prepared.failedCount === 0) {
        const updatedGrant: StoredGrantRecord = {
          ...existing,
          sessionSalt: newSalt,
          sessionIterations: PBKDF2_ITERATIONS,
          pbkdf2Iterations: PBKDF2_ITERATIONS,
          migratedFromLegacyAt: new Date().toISOString(),
        };
        await commitAtomicReencryption(db, updatedGrant, prepared);
        activeKeysByScope.set(userScope, nextDerived.key);
        return true;
      }
    }

    activeKeysByScope.set(userScope, derived.key);
    return true;
  } finally {
    db.close();
  }
}

export async function configureOfflinePin(userScope: string, passphrase: string): Promise<void> {
  const db = await openOfflineDb();
  try {
    const existing = await idbGet<StoredGrantRecord>(db, STORE_GRANTS, userScope);
    if (!existing) {
      throw new Error("Sessão offline não autorizada ainda. Conecte-se primeiro.");
    }
    const { deviceId } = await getOrCreateDeviceId();
    // Always validates strong passphrase and derives with 600,000 PBKDF2-SHA256 iterations
    const { key, pinRecord } = await createPinKeyMaterial(passphrase, userScope, deviceId);

    const updatedGrant: StoredGrantRecord = {
      ...existing,
      pinRecord,
      hasPin: true,
      authMethod: "passphrase",
      pbkdf2Iterations: PBKDF2_ITERATIONS,
    };

    const oldKey = activeKeysByScope.get(userScope) || null;
    if (oldKey) {
      const prepared = await prepareReencryptedRows(db, userScope, deviceId, oldKey, key);
      if (prepared.failedCount > 0) {
        throw new Error(
          "Não foi possível migrar todos os dados locais com segurança. Nenhum rascunho foi alterado; tente novamente."
        );
      }
      await commitAtomicReencryption(db, updatedGrant, prepared);
    } else {
      await idbPut(db, STORE_GRANTS, updatedGrant);
    }

    activeKeysByScope.set(userScope, key);
  } finally {
    db.close();
  }
}

export const configureOfflinePassphrase = configureOfflinePin;

export async function unlockOfflineWithPin(
  userScope: string,
  passphrase: string
): Promise<boolean> {
  const db = await openOfflineDb();
  try {
    const existing = await idbGet<StoredGrantRecord>(db, STORE_GRANTS, userScope);
    if (!existing || !existing.pinRecord || !isOfflineGrantValid(existing)) {
      return false;
    }
    const { deviceId } = await getOrCreateDeviceId();
    if (existing.deviceId !== deviceId) return false;

    const currentIterations = existing.pinRecord.iterations || PBKDF2_ITERATIONS_LEGACY;
    const verifiedKey = await verifyAndDerivePinKey(
      passphrase,
      userScope,
      deviceId,
      existing.pinRecord
    );
    if (!verifiedKey) return false;

    // Seamless atomic migration from legacy PBKDF2 (< 600,000) to 600,000 iterations
    // Preserves ALL snapshots, pending drafts, and sync queue entries!
    if (currentIterations < PBKDF2_ITERATIONS) {
      const { key: upgradedKey, pinRecord: upgradedRecord } = await createPinKeyMaterial(
        passphrase,
        userScope,
        deviceId,
        { iterations: PBKDF2_ITERATIONS, skipStrengthValidation: true }
      );
      const prepared = await prepareReencryptedRows(
        db,
        userScope,
        deviceId,
        verifiedKey,
        upgradedKey
      );
      if (prepared.failedCount === 0) {
        const updatedGrant: StoredGrantRecord = {
          ...existing,
          pinRecord: upgradedRecord,
          hasPin: true,
          authMethod: "passphrase",
          pbkdf2Iterations: PBKDF2_ITERATIONS,
          migratedFromLegacyAt: new Date().toISOString(),
        };
        await commitAtomicReencryption(db, updatedGrant, prepared);
        activeKeysByScope.set(userScope, upgradedKey);
        return true;
      }
      // If any row failed to decrypt/re-encrypt, keep legacy vault untouched so nothing is lost
    }

    activeKeysByScope.set(userScope, verifiedKey);
    return true;
  } finally {
    db.close();
  }
}

export const unlockOfflineWithPassphrase = unlockOfflineWithPin;

export async function saveEncryptedSnapshot<T>(
  userScope: string,
  kind: OfflineSnapshotKind,
  data: T
): Promise<void> {
  const key = activeKeysByScope.get(userScope);
  if (!key) return;
  const { deviceId } = await getOrCreateDeviceId();
  const env = await encryptJsonPayload(key, data);
  const nowIso = new Date().toISOString();
  const db = await openOfflineDb();
  try {
    await idbPut<EncryptedRecordRow>(db, STORE_SNAPSHOTS, {
      key: `${userScope}::${deviceId}::${kind}`,
      userScope,
      deviceId,
      kind,
      updatedAt: nowIso,
      env,
    });
    const grant = await idbGet<StoredGrantRecord>(db, STORE_GRANTS, userScope);
    if (grant) {
      await idbPut(db, STORE_GRANTS, { ...grant, lastSyncedAt: nowIso });
    }
  } finally {
    db.close();
  }
}

export async function loadEncryptedSnapshot<T>(
  userScope: string,
  kind: OfflineSnapshotKind
): Promise<T | null> {
  const key = activeKeysByScope.get(userScope);
  if (!key) return null;
  const { deviceId } = await getOrCreateDeviceId();
  const db = await openOfflineDb();
  try {
    const row = await idbGet<EncryptedRecordRow>(
      db,
      STORE_SNAPSHOTS,
      `${userScope}::${deviceId}::${kind}`
    );
    if (!row || row.userScope !== userScope || row.deviceId !== deviceId) return null;
    return await decryptJsonPayload<T>(key, row.env);
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function saveDraftOrder(
  userScope: string,
  draft: OfflineDraftOrder
): Promise<void> {
  const key = activeKeysByScope.get(userScope);
  if (!key) throw new Error("Cofre offline bloqueado. Desbloqueie antes de salvar rascunhos.");
  const { deviceId } = await getOrCreateDeviceId();
  const env = await encryptJsonPayload(key, draft);
  const db = await openOfflineDb();
  try {
    await idbPut<EncryptedRecordRow>(db, STORE_DRAFTS, {
      key: `${userScope}::${deviceId}::${draft.localId}`,
      userScope,
      deviceId,
      updatedAt: draft.updatedAt,
      env,
    });
  } finally {
    db.close();
  }
}

export async function listDraftOrders(userScope: string): Promise<OfflineDraftOrder[]> {
  const key = activeKeysByScope.get(userScope);
  if (!key) return [];
  const { deviceId } = await getOrCreateDeviceId();
  const db = await openOfflineDb();
  try {
    const rows = await idbGetAllByScope<EncryptedRecordRow>(db, STORE_DRAFTS, userScope);
    const out: OfflineDraftOrder[] = [];
    for (const row of rows) {
      if (row.deviceId !== deviceId) continue;
      try {
        out.push(await decryptJsonPayload<OfflineDraftOrder>(key, row.env));
      } catch {
        // Ignore undecryptable row
      }
    }
    return out.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  } finally {
    db.close();
  }
}

export async function deleteDraftOrder(userScope: string, localId: string): Promise<void> {
  const { deviceId } = await getOrCreateDeviceId();
  const db = await openOfflineDb();
  try {
    await idbDelete(db, STORE_DRAFTS, `${userScope}::${deviceId}::${localId}`);
  } finally {
    db.close();
  }
}

export async function saveQueueItem(
  userScope: string,
  item: OfflineQueueItem
): Promise<void> {
  const key = activeKeysByScope.get(userScope);
  if (!key) throw new Error("Cofre offline bloqueado. Desbloqueie antes de enfileirar alterações.");
  const { deviceId } = await getOrCreateDeviceId();
  const env = await encryptJsonPayload(key, item);
  const db = await openOfflineDb();
  try {
    await idbPut<EncryptedRecordRow>(db, STORE_QUEUE, {
      key: `${userScope}::${deviceId}::${item.id}`,
      userScope,
      deviceId,
      updatedAt: item.updatedAt,
      env,
    });
  } finally {
    db.close();
  }
}

export async function listQueueItems(userScope: string): Promise<OfflineQueueItem[]> {
  const key = activeKeysByScope.get(userScope);
  if (!key) return [];
  const { deviceId } = await getOrCreateDeviceId();
  const db = await openOfflineDb();
  try {
    const rows = await idbGetAllByScope<EncryptedRecordRow>(db, STORE_QUEUE, userScope);
    const out: OfflineQueueItem[] = [];
    for (const row of rows) {
      if (row.deviceId !== deviceId) continue;
      try {
        out.push(await decryptJsonPayload<OfflineQueueItem>(key, row.env));
      } catch {
        // Ignore undecryptable row
      }
    }
    return out.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  } finally {
    db.close();
  }
}

export async function deleteQueueItem(userScope: string, id: string): Promise<void> {
  const { deviceId } = await getOrCreateDeviceId();
  const db = await openOfflineDb();
  try {
    await idbDelete(db, STORE_QUEUE, `${userScope}::${deviceId}::${id}`);
  } finally {
    db.close();
  }
}

export async function clearUserOfflineVault(userScope: string): Promise<void> {
  lockOfflineKey(userScope);
  const { deviceId } = await getOrCreateDeviceId();
  const db = await openOfflineDb();
  try {
    await idbDelete(db, STORE_GRANTS, userScope);
    for (const kind of SNAPSHOT_KINDS) {
      await idbDelete(db, STORE_SNAPSHOTS, `${userScope}::${deviceId}::${kind}`);
    }
    const drafts = await idbGetAllByScope<EncryptedRecordRow>(db, STORE_DRAFTS, userScope);
    for (const row of drafts) {
      await idbDelete(db, STORE_DRAFTS, row.key);
    }
    const queueRows = await idbGetAllByScope<EncryptedRecordRow>(db, STORE_QUEUE, userScope);
    for (const row of queueRows) {
      await idbDelete(db, STORE_QUEUE, row.key);
    }
  } finally {
    db.close();
  }
}

export async function exportEncryptedVaultTransferPackage(
  userScope: string,
  transferPassphrase: string
): Promise<EncryptedVaultTransferPackage> {
  if (!activeKeysByScope.has(userScope)) {
    throw new Error("Desbloqueie o cofre offline antes de exportar o pacote de migração.");
  }
  const [drafts, queueItems] = await Promise.all([
    listDraftOrders(userScope),
    listQueueItems(userScope),
  ]);
  return createVaultTransferBundle({
    userScope,
    passphrase: transferPassphrase,
    drafts,
    queueItems,
  });
}

export async function importEncryptedVaultTransferPackage(
  userScope: string,
  rawPackageJson: string,
  transferPassphrase: string
): Promise<{
  importedDrafts: number;
  importedQueueItems: number;
  skippedDuplicates: number;
  sourceOrigin: string;
}> {
  if (!activeKeysByScope.has(userScope)) {
    throw new Error("Desbloqueie o cofre offline neste dispositivo antes de importar o pacote.");
  }

  const decrypted = await decryptVaultTransferBundle({
    expectedUserScope: userScope,
    passphrase: transferPassphrase,
    rawPackage: rawPackageJson,
  });

  const { deviceId } = await getOrCreateDeviceId();
  const [existingDrafts, existingQueue] = await Promise.all([
    listDraftOrders(userScope),
    listQueueItems(userScope),
  ]);

  const existingDraftIds = new Set(existingDrafts.map((d) => d.localId));
  const existingQueueIds = new Set(existingQueue.map((q) => q.id));

  let importedDrafts = 0;
  let importedQueueItems = 0;
  let skippedDuplicates = 0;

  for (const draft of decrypted.drafts) {
    if (!draft?.localId) continue;
    if (existingDraftIds.has(draft.localId)) {
      skippedDuplicates += 1;
      continue;
    }
    await saveDraftOrder(userScope, {
      ...draft,
      userScope,
      deviceId,
    });
    existingDraftIds.add(draft.localId);
    importedDrafts += 1;
  }

  for (const item of decrypted.queueItems) {
    if (!item?.id || item.status === "synced") continue;
    if (existingQueueIds.has(item.id)) {
      skippedDuplicates += 1;
      continue;
    }
    await saveQueueItem(userScope, {
      ...item,
      userScope,
      deviceId,
      status: item.status === "syncing" ? "pending" : item.status,
    });
    existingQueueIds.add(item.id);
    importedQueueItems += 1;
  }

  return {
    importedDrafts,
    importedQueueItems,
    skippedDuplicates,
    sourceOrigin: decrypted.sourceOrigin,
  };
}

