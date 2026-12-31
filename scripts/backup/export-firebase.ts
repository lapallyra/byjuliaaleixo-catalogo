import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { getApps, getApp, initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore, type DocumentSnapshot, type Firestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { getAuth } from "firebase-admin/auth";
import {
  ALL_KNOWN_ROOT_COLLECTIONS,
  CONFIG_SNAPSHOT_FILES,
  KNOWN_SUBCOLLECTIONS_BY_PARENT,
  OFFICIAL_FIREBASE_CONFIG,
} from "./collections.js";
import {
  safeResolveInside,
  serializeFirestoreValue,
  sha256File,
  shouldIncludeForIncremental,
  type SerializedDocRecord,
} from "./serializer.js";

export interface BackupArtifactEntry {
  relativePath: string;
  kind: "firestore" | "firestore_subcollection" | "storage_object" | "storage_metadata" | "auth" | "config";
  count?: number;
  sizeBytes: number;
  sha256: string;
}

export interface BackupManifest {
  schemaVersion: 1;
  backupId: string;
  mode: "full" | "incremental";
  referenceTimestampUtc: string;
  completedAtUtc: string;
  incrementalSinceUtc: string | null;
  source: {
    projectId: string;
    firestoreDatabaseId: string;
    storageBucket: string;
  };
  git: {
    available: boolean;
    commit?: string;
    branch?: string;
    dirty?: boolean;
  };
  summary: {
    firestoreCollectionsCount: number;
    firestoreDocumentsTotal: number;
    firestoreSubcollectionsCount: number;
    firestoreSubdocumentsTotal: number;
    storageObjectsCount: number;
    storageTotalBytes: number;
    authUsersCount: number;
    configFilesCount: number;
    errorsCount: number;
  };
  collectionCounts: Record<string, number>;
  subcollectionCounts: Record<string, number>;
  artifacts: BackupArtifactEntry[];
  warnings: string[];
}

interface CliOptions {
  outputDir: string;
  sinceIso: string | null;
  dryRun: boolean;
  skipFirestore: boolean;
  skipStorage: boolean;
  skipAuth: boolean;
  skipConfigs: boolean;
}

function parseCliArgs(argv: string[]): CliOptions {
  let outputDir = "";
  let sinceIso: string | null = null;
  let dryRun = false;
  let skipFirestore = false;
  let skipStorage = false;
  let skipAuth = false;
  let skipConfigs = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--output" && argv[i + 1]) {
      outputDir = argv[++i];
    } else if (arg === "--since" && argv[i + 1]) {
      sinceIso = argv[++i];
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--skip-firestore") {
      skipFirestore = true;
    } else if (arg === "--skip-storage") {
      skipStorage = true;
    } else if (arg === "--skip-auth") {
      skipAuth = true;
    } else if (arg === "--skip-configs") {
      skipConfigs = true;
    }
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  if (!outputDir) {
    outputDir = path.join(process.cwd(), "backups", `lapallyra_${stamp}`);
  } else {
    outputDir = path.resolve(outputDir);
  }

  // Bloqueia gravação dentro de pastas públicas/versionadas de código
  const forbiddenDirs = ["src", "public", "api"].map((d) => path.resolve(process.cwd(), d));
  for (const forbidden of forbiddenDirs) {
    if (outputDir === forbidden || outputDir.startsWith(forbidden + path.sep)) {
      throw new Error(`Destino proibido para backup privado: ${outputDir}`);
    }
  }

  if (sinceIso !== null && !Number.isFinite(Date.parse(sinceIso))) {
    throw new Error(`Valor inválido para --since (esperado ISO-8601): ${sinceIso}`);
  }

  return {
    outputDir,
    sinceIso,
    dryRun,
    skipFirestore,
    skipStorage,
    skipAuth,
    skipConfigs,
  };
}

function readGitMetadata(): BackupManifest["git"] {
  try {
    const commit = execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString("utf8")
      .trim();
    const branch = execSync("git rev-parse --abbrev-ref HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString("utf8")
      .trim();
    const status = execSync("git status --porcelain", { stdio: ["ignore", "pipe", "ignore"] })
      .toString("utf8")
      .trim();
    return { available: true, commit, branch, dirty: status.length > 0 };
  } catch {
    return { available: false };
  }
}

function hasReadCredentialsEnv(): { hasAdcHint: boolean; mode: string } {
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()) {
    return { hasAdcHint: true, mode: "GOOGLE_APPLICATION_CREDENTIALS" };
  }
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON?.trim()) {
    return { hasAdcHint: true, mode: "GOOGLE_APPLICATION_CREDENTIALS_JSON" };
  }
  if (process.env.FIREBASE_SERVICE_ACCOUNT?.trim() || process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim()) {
    return { hasAdcHint: true, mode: "FIREBASE_SERVICE_ACCOUNT" };
  }
  if (process.env.FIREBASE_CLIENT_EMAIL?.trim() && process.env.FIREBASE_PRIVATE_KEY?.trim()) {
    return { hasAdcHint: true, mode: "FIREBASE_CLIENT_EMAIL+KEY" };
  }
  return { hasAdcHint: false, mode: "NONE_DETECTED_IN_ENV" };
}

function initFirebaseAdminReadOnly() {
  const { projectId, firestoreDatabaseId, storageBucket } = OFFICIAL_FIREBASE_CONFIG;
  const app =
    getApps().length > 0
      ? getApp()
      : initializeApp({
          credential: applicationDefault(),
          projectId,
          storageBucket,
        });

  const db =
    firestoreDatabaseId && String(firestoreDatabaseId) !== "(default)"
      ? getFirestore(app, firestoreDatabaseId)
      : getFirestore(app);

  const storage = getStorage(app);
  const auth = getAuth(app);
  return { app, db, storage, auth, bucketName: storageBucket };
}

function toSerializedRecord(
  docSnap: DocumentSnapshot,
  collectionName: string,
  parentPath: string | null,
  subcollection: string | null
): SerializedDocRecord {
  const raw = docSnap.data() || {};
  return {
    path: docSnap.ref.path,
    collection: collectionName,
    id: docSnap.id,
    parentPath,
    subcollection,
    createTime: docSnap.createTime ? docSnap.createTime.toDate().toISOString() : null,
    updateTime: docSnap.updateTime ? docSnap.updateTime.toDate().toISOString() : null,
    data: serializeFirestoreValue(raw) as Record<string, unknown>,
  };
}

async function exportSubcollectionsRecursive(
  docSnap: DocumentSnapshot,
  rootCollection: string,
  sinceMs: number | null,
  subStreams: Map<string, fs.WriteStream>,
  subCounts: Record<string, number>,
  outputDir: string
): Promise<void> {
  const discovered = await docSnap.ref.listCollections();
  const knownNames = KNOWN_SUBCOLLECTIONS_BY_PARENT[rootCollection] || [];
  const subNameSet = new Set<string>([...discovered.map((c) => c.id), ...knownNames]);

  for (const subName of subNameSet) {
    const subColRef = docSnap.ref.collection(subName);
    const snap = await subColRef.get();
    if (snap.empty) continue;

    const key = `${rootCollection}__${subName}`;
    let stream = subStreams.get(key);
    if (!stream) {
      const rel = `firestore_subcollections/${key}.ndjson`;
      const abs = safeResolveInside(outputDir, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      stream = fs.createWriteStream(abs, { encoding: "utf8" });
      subStreams.set(key, stream);
      subCounts[key] = 0;
    }

    for (const subDoc of snap.docs) {
      const serialized = toSerializedRecord(subDoc, rootCollection, docSnap.ref.path, subName);
      if (shouldIncludeForIncremental(serialized, sinceMs)) {
        stream.write(JSON.stringify(serialized) + "\n");
        subCounts[key] = (subCounts[key] || 0) + 1;
      }
      // Recurse for nested subcollections
      await exportSubcollectionsRecursive(subDoc, `${rootCollection}/${subName}`, sinceMs, subStreams, subCounts, outputDir);
    }
  }
}

async function closeWriteStream(stream: fs.WriteStream): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.end(() => resolve());
    stream.on("error", reject);
  });
}

async function exportFirestore(
  db: Firestore,
  outputDir: string,
  sinceMs: number | null,
  warnings: string[]
): Promise<{
  collectionCounts: Record<string, number>;
  subcollectionCounts: Record<string, number>;
  artifacts: BackupArtifactEntry[];
}> {
  const discoveredRoot = await db.listCollections();
  const rootSet = new Set<string>([
    ...ALL_KNOWN_ROOT_COLLECTIONS,
    ...discoveredRoot.map((c) => c.id),
  ]);
  const sortedRoots = Array.from(rootSet).sort();

  const extraDiscovered = discoveredRoot
    .map((c) => c.id)
    .filter((id) => !(ALL_KNOWN_ROOT_COLLECTIONS as readonly string[]).includes(id));
  if (extraDiscovered.length > 0) {
    warnings.push(`Coleções extras descobertas dinamicamente: ${extraDiscovered.join(", ")}`);
  }

  const firestoreDir = safeResolveInside(outputDir, "firestore");
  fs.mkdirSync(firestoreDir, { recursive: true });

  const collectionCounts: Record<string, number> = {};
  const subcollectionCounts: Record<string, number> = {};
  const subStreams = new Map<string, fs.WriteStream>();
  const artifacts: BackupArtifactEntry[] = [];

  for (const colName of sortedRoots) {
    const rel = `firestore/${colName}.ndjson`;
    const abs = safeResolveInside(outputDir, rel);
    const stream = fs.createWriteStream(abs, { encoding: "utf8" });
    let count = 0;

    let lastDoc: DocumentSnapshot | undefined;
    const pageSize = 500;
    while (true) {
      let query = db.collection(colName).orderBy("__name__").limit(pageSize);
      if (lastDoc) query = query.startAfter(lastDoc);
      const snap = await query.get();
      if (snap.empty) break;

      for (const docSnap of snap.docs) {
        const serialized = toSerializedRecord(docSnap, colName, null, null);
        if (shouldIncludeForIncremental(serialized, sinceMs)) {
          stream.write(JSON.stringify(serialized) + "\n");
          count++;
        }
        await exportSubcollectionsRecursive(docSnap, colName, sinceMs, subStreams, subcollectionCounts, outputDir);
      }

      lastDoc = snap.docs[snap.docs.length - 1];
      if (snap.size < pageSize) break;
    }

    await closeWriteStream(stream);
    collectionCounts[colName] = count;
    const { sha256, sizeBytes } = await sha256File(abs);
    artifacts.push({ relativePath: rel, kind: "firestore", count, sizeBytes, sha256 });
    console.log(`[Firestore] ${colName}: ${count} doc(s) exportado(s)`);
  }

  for (const [key, stream] of subStreams.entries()) {
    await closeWriteStream(stream);
    const rel = `firestore_subcollections/${key}.ndjson`;
    const abs = safeResolveInside(outputDir, rel);
    const { sha256, sizeBytes } = await sha256File(abs);
    const count = subcollectionCounts[key] || 0;
    artifacts.push({ relativePath: rel, kind: "firestore_subcollection", count, sizeBytes, sha256 });
    console.log(`[Firestore Sub] ${key}: ${count} doc(s) exportado(s)`);
  }

  return { collectionCounts, subcollectionCounts, artifacts };
}

async function exportStorage(
  bucketName: string,
  storage: ReturnType<typeof getStorage>,
  outputDir: string,
  sinceMs: number | null,
  warnings: string[]
): Promise<{ objectsCount: number; totalBytes: number; artifacts: BackupArtifactEntry[] }> {
  const bucket = storage.bucket(bucketName);
  const [files] = await bucket.getFiles();
  const metaRel = "storage/metadata.ndjson";
  const metaAbs = safeResolveInside(outputDir, metaRel);
  fs.mkdirSync(path.dirname(metaAbs), { recursive: true });
  const metaStream = fs.createWriteStream(metaAbs, { encoding: "utf8" });

  let objectsCount = 0;
  let totalBytes = 0;
  const artifacts: BackupArtifactEntry[] = [];

  for (const file of files) {
    if (file.name.endsWith("/")) continue;
    const [meta] = await file.getMetadata();
    const updatedIso = typeof meta.updated === "string" ? meta.updated : null;
    const updatedMs = updatedIso ? Date.parse(updatedIso) : null;
    if (sinceMs !== null && updatedMs !== null && Number.isFinite(updatedMs) && updatedMs < sinceMs) {
      continue;
    }

    const objRel = `storage/objects/${file.name}`;
    const objAbs = safeResolveInside(outputDir, objRel);
    fs.mkdirSync(path.dirname(objAbs), { recursive: true });

    await file.download({ destination: objAbs });
    const { sha256, sizeBytes } = await sha256File(objAbs);

    const record = {
      name: file.name,
      localRelativePath: objRel,
      sizeBytes,
      declaredSizeBytes: meta.size ? Number(meta.size) : null,
      contentType: meta.contentType || null,
      md5Hash: meta.md5Hash || null,
      crc32c: meta.crc32c || null,
      timeCreated: meta.timeCreated || null,
      updated: updatedIso,
      customMetadata: meta.metadata || null,
      sha256,
    };

    if (record.declaredSizeBytes !== null && record.declaredSizeBytes !== sizeBytes) {
      warnings.push(`Divergência de tamanho no Storage object: ${file.name}`);
    }

    metaStream.write(JSON.stringify(record) + "\n");
    artifacts.push({ relativePath: objRel, kind: "storage_object", sizeBytes, sha256 });
    objectsCount++;
    totalBytes += sizeBytes;
  }

  await closeWriteStream(metaStream);
  const metaDigest = await sha256File(metaAbs);
  artifacts.push({
    relativePath: metaRel,
    kind: "storage_metadata",
    count: objectsCount,
    sizeBytes: metaDigest.sizeBytes,
    sha256: metaDigest.sha256,
  });

  console.log(`[Storage] ${objectsCount} arquivo(s) exportado(s) (${totalBytes} bytes)`);
  return { objectsCount, totalBytes, artifacts };
}

async function exportAuthUsers(
  auth: ReturnType<typeof getAuth>,
  outputDir: string,
  warnings: string[]
): Promise<{ count: number; artifact: BackupArtifactEntry }> {
  const rel = "auth/users.ndjson";
  const abs = safeResolveInside(outputDir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const stream = fs.createWriteStream(abs, { encoding: "utf8" });

  let count = 0;
  let nextPageToken: string | undefined;
  do {
    const result = await auth.listUsers(1000, nextPageToken);
    for (const user of result.users) {
      // Gravado somente em arquivo privado fora do GitHub; nunca impresso em logs.
      const row = {
        uid: user.uid,
        email: user.email || null,
        emailVerified: user.emailVerified,
        displayName: user.displayName || null,
        disabled: user.disabled,
        customClaims: user.customClaims || null,
        providers: user.providerData.map((p) => ({
          providerId: p.providerId,
          uid: p.uid,
        })),
        creationTime: user.metadata.creationTime || null,
        lastSignInTime: user.metadata.lastSignInTime || null,
      };
      stream.write(JSON.stringify(row) + "\n");
      count++;
    }
    nextPageToken = result.pageToken;
  } while (nextPageToken);

  await closeWriteStream(stream);
  const { sha256, sizeBytes } = await sha256File(abs);
  warnings.push(
    "Exportação Admin SDK preserva UIDs, e-mails, provedores e claims. Caso existam usuários com senha (email/password), exporte hashes scrypt separadamente via Firebase CLI."
  );
  console.log(`[Auth] ${count} usuário(s) exportado(s) (metadados protegidos, não exibidos em log)`);
  return {
    count,
    artifact: { relativePath: rel, kind: "auth", count, sizeBytes, sha256 },
  };
}

async function exportConfigsSnapshot(
  outputDir: string,
  warnings: string[]
): Promise<BackupArtifactEntry[]> {
  const artifacts: BackupArtifactEntry[] = [];
  for (const fileName of CONFIG_SNAPSHOT_FILES) {
    const srcAbs = path.resolve(process.cwd(), fileName);
    if (!fs.existsSync(srcAbs)) {
      warnings.push(`Arquivo de configuração ausente para snapshot: ${fileName}`);
      continue;
    }
    const rel = `config/${fileName}`;
    const destAbs = safeResolveInside(outputDir, rel);
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    fs.copyFileSync(srcAbs, destAbs);
    const { sha256, sizeBytes } = await sha256File(destAbs);
    artifacts.push({ relativePath: rel, kind: "config", sizeBytes, sha256 });
  }
  console.log(`[Config] ${artifacts.length} arquivo(s) de regras/índices/projeto copiado(s)`);
  return artifacts;
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  const credStatus = hasReadCredentialsEnv();
  const git = readGitMetadata();
  const referenceTimestampUtc = new Date().toISOString();

  console.log("=== BACKUP INTEGRAL LA PALLYRA — ETAPA 02A ===");
  console.log(`Projeto: ${OFFICIAL_FIREBASE_CONFIG.projectId}`);
  console.log(`Firestore DB: ${OFFICIAL_FIREBASE_CONFIG.firestoreDatabaseId}`);
  console.log(`Bucket: ${OFFICIAL_FIREBASE_CONFIG.storageBucket}`);
  console.log(`Modo: ${options.sinceIso ? `incremental (desde ${options.sinceIso})` : "completo"}`);
  console.log(`Coleções catalogadas: ${ALL_KNOWN_ROOT_COLLECTIONS.length} (+ descoberta dinâmica)`);
  console.log(`Credenciais em env: ${credStatus.mode}`);
  console.log(`Git disponível: ${git.available ? `sim (${git.branch}@${git.commit?.slice(0, 7)})` : "não"}`);

  if (options.dryRun) {
    console.log("DRY-RUN concluído: nenhuma conexão externa ou escrita foi executada.");
    console.log(`Destino privado configurado: ${options.outputDir}`);
    return;
  }

  fs.mkdirSync(options.outputDir, { recursive: true, mode: 0o700 });

  const warnings: string[] = [];
  const artifacts: BackupArtifactEntry[] = [];
  let collectionCounts: Record<string, number> = {};
  let subcollectionCounts: Record<string, number> = {};
  let storageObjectsCount = 0;
  let storageTotalBytes = 0;
  let authUsersCount = 0;

  if (!options.skipConfigs) {
    artifacts.push(...(await exportConfigsSnapshot(options.outputDir, warnings)));
  }

  const sinceMs = options.sinceIso ? Date.parse(options.sinceIso) : null;
  const needFirebase = !options.skipFirestore || !options.skipStorage || !options.skipAuth;

  if (needFirebase) {
    const { db, storage, auth, bucketName } = initFirebaseAdminReadOnly();

    if (!options.skipFirestore) {
      const fsResult = await exportFirestore(db, options.outputDir, sinceMs, warnings);
      collectionCounts = fsResult.collectionCounts;
      subcollectionCounts = fsResult.subcollectionCounts;
      artifacts.push(...fsResult.artifacts);
    }

    if (!options.skipStorage) {
      const stResult = await exportStorage(bucketName, storage, options.outputDir, sinceMs, warnings);
      storageObjectsCount = stResult.objectsCount;
      storageTotalBytes = stResult.totalBytes;
      artifacts.push(...stResult.artifacts);
    }

    if (!options.skipAuth) {
      const authResult = await exportAuthUsers(auth, options.outputDir, warnings);
      authUsersCount = authResult.count;
      artifacts.push(authResult.artifact);
    }
  }

  const manifest: BackupManifest = {
    schemaVersion: 1,
    backupId: `bkp_${crypto.randomUUID().slice(0, 12)}`,
    mode: options.sinceIso ? "incremental" : "full",
    referenceTimestampUtc,
    completedAtUtc: new Date().toISOString(),
    incrementalSinceUtc: options.sinceIso,
    source: { ...OFFICIAL_FIREBASE_CONFIG },
    git,
    summary: {
      firestoreCollectionsCount: Object.keys(collectionCounts).length,
      firestoreDocumentsTotal: Object.values(collectionCounts).reduce((a, b) => a + b, 0),
      firestoreSubcollectionsCount: Object.keys(subcollectionCounts).length,
      firestoreSubdocumentsTotal: Object.values(subcollectionCounts).reduce((a, b) => a + b, 0),
      storageObjectsCount,
      storageTotalBytes,
      authUsersCount,
      configFilesCount: artifacts.filter((a) => a.kind === "config").length,
      errorsCount: 0,
    },
    collectionCounts,
    subcollectionCounts,
    artifacts,
    warnings,
  };

  const manifestAbs = safeResolveInside(options.outputDir, "manifest.json");
  fs.writeFileSync(manifestAbs, JSON.stringify(manifest, null, 2), { encoding: "utf8", mode: 0o600 });
  console.log(`Manifesto gravado em: ${manifestAbs}`);
  console.log("EXPORTAÇÃO FINALIZADA. Execute agora `npm run backup:verify -- <diretorio>` para validar integridade.");
}

main().catch((err) => {
  console.error("[ERRO BACKUP]", err instanceof Error ? err.message : String(err));
  console.error(
    "Verifique se possui credenciais Application Default Credentials válidas e papéis somente-leitura: roles/datastore.viewer, roles/storage.objectViewer e roles/firebaseauth.viewer."
  );
  process.exit(1);
});
