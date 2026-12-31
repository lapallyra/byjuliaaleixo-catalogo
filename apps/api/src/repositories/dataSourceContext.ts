import { dbAdmin, hasAdminCredentials } from "../config/firebaseAdmin.js";
import { getPostgresDb, type PostgresDatabase } from "../db/index.js";
import { createFirebaseRepositoryRegistry } from "./firebase/FirebaseRepositories.js";
import {
  createFirestoreRestAdapter,
  isFirestoreRestFallbackConfigured,
} from "./firebase/FirestoreRestAdapter.js";
import { createPostgresRepositoryRegistry } from "./postgres/PostgresRepositories.js";
import {
  createPostgresRelationalStore,
  type RelationalDbAdapter,
} from "./postgres/PostgresRelationalStore.js";
import type { DataSourceMode, IRepositoryRegistry } from "./types.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyActiveDb = any;

interface TestDataSourceOverride {
  mode: DataSourceMode;
  postgresDb?: PostgresDatabase | null;
  firebaseDb?: AnyActiveDb | null;
}

let testOverride: TestDataSourceOverride | null = null;
let cachedPgAdapterDb: PostgresDatabase | null = null;
let cachedPgAdapter: RelationalDbAdapter | null = null;
let cachedFirestoreRestAdapter: AnyActiveDb | null = null;

function getCachedFirestoreRestAdapter(): AnyActiveDb {
  if (!cachedFirestoreRestAdapter) {
    cachedFirestoreRestAdapter = createFirestoreRestAdapter();
  }
  return cachedFirestoreRestAdapter;
}

/**
 * Resolve o provider ativo (`firebase` por padrão em produção; `postgres` quando
 * `DATA_SOURCE_MODE=postgres` ou override explícito em testes isolados).
 */
export function getActiveDataSourceMode(
  override?: string,
  env: NodeJS.ProcessEnv = process.env
): DataSourceMode {
  if (!override && testOverride) {
    return testOverride.mode;
  }
  const raw = (override ?? env.DATA_SOURCE_MODE ?? "firebase").trim().toLowerCase();
  if (raw === "postgres" || raw === "postgresql" || raw === "supabase") {
    return "postgres";
  }
  return "firebase";
}

/**
 * Injeta uma fonte isolada (ex.: PGlite em memória ou mock Firestore em memória)
 * exclusivamente para testes automatizados dual-mode, garantindo isolamento absoluto
 * entre fontes e zero contato com produção.
 */
export function setActiveDataSourceForTesting(override: TestDataSourceOverride): void {
  testOverride = override;
  cachedPgAdapterDb = null;
  cachedPgAdapter = null;
}

export function resetActiveDataSourceForTesting(): void {
  testOverride = null;
  cachedPgAdapterDb = null;
  cachedPgAdapter = null;
}

/**
 * Indica se a fonte de dados configurada em `DATA_SOURCE_MODE` está pronta para
 * atender leituras e escritas (substitui verificações diretas a `hasAdminCredentials`).
 */
export function isDataSourceReady(): boolean {
  const mode = getActiveDataSourceMode();
  if (mode === "postgres") {
    return Boolean(testOverride?.postgresDb ?? getPostgresDb());
  }
  return Boolean(
    testOverride?.firebaseDb || hasAdminCredentials || isFirestoreRestFallbackConfigured()
  );
}

/**
 * Retorna exclusivamente o adaptador da fonte selecionada por `DATA_SOURCE_MODE`.
 * - Modo `postgres`: retorna `PostgresRelationalStore` conectado às 88 tabelas PostgreSQL (nunca toca Firestore).
 * - Modo `firebase`: retorna Firestore Admin (`dbAdmin`) quando Service Account está configurado,
 *   ou o `FirestoreRestAdapter` (avaliando `firestore.rules` via REST API v1) em ambientes sem Service Account.
 */
export function getActiveDb(): AnyActiveDb {
  const mode = getActiveDataSourceMode();
  if (mode === "postgres") {
    const pgDb = testOverride?.postgresDb ?? getPostgresDb();
    if (!pgDb) {
      throw new Error(
        "DATA_SOURCE_MODE='postgres' selecionado, mas DATABASE_URL não está configurado neste ambiente."
      );
    }
    if (cachedPgAdapter && cachedPgAdapterDb === pgDb) {
      return cachedPgAdapter;
    }
    cachedPgAdapterDb = pgDb;
    cachedPgAdapter = createPostgresRelationalStore(pgDb);
    return cachedPgAdapter;
  }

  if (testOverride?.firebaseDb) {
    return testOverride.firebaseDb;
  }
  if (!hasAdminCredentials && isFirestoreRestFallbackConfigured()) {
    return getCachedFirestoreRestAdapter();
  }
  return dbAdmin;
}

/**
 * Retorna o `IRepositoryRegistry` vinculado exclusivamente à fonte ativa.
 */
export function getActiveRepositoryRegistry(): IRepositoryRegistry {
  const mode = getActiveDataSourceMode();
  if (mode === "postgres") {
    const pgDb = testOverride?.postgresDb ?? getPostgresDb();
    if (!pgDb) {
      throw new Error(
        "DATA_SOURCE_MODE='postgres' selecionado, mas DATABASE_URL não está configurado neste ambiente."
      );
    }
    return createPostgresRepositoryRegistry(pgDb);
  }
  const fbDb =
    testOverride?.firebaseDb ??
    (!hasAdminCredentials && isFirestoreRestFallbackConfigured()
      ? getCachedFirestoreRestAdapter()
      : undefined);
  return createFirebaseRepositoryRegistry(fbDb);
}

/**
 * Proxy dinâmico vinculado sempre à fonte ativa de `DATA_SOURCE_MODE`.
 * Permite que todos os controladores e serviços existentes selecionem
 * consistentemente Firebase ou PostgreSQL sem acoplamento direto ao SDK.
 */
export const activeDb: AnyActiveDb = new Proxy(
  {},
  {
    get(_target, prop) {
      const targetDb = getActiveDb();
      const val = targetDb[prop as keyof typeof targetDb];
      return typeof val === "function" ? val.bind(targetDb) : val;
    },
  }
);
