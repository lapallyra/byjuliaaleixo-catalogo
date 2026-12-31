import { getPostgresDb, type PostgresDatabase } from "../db/index.js";
import { createFirebaseRepositoryRegistry } from "./firebase/FirebaseRepositories.js";
import { createPostgresRepositoryRegistry } from "./postgres/PostgresRepositories.js";
import {
  getActiveDataSourceMode,
  getActiveRepositoryRegistry,
} from "./dataSourceContext.js";
import type { DataSourceMode, IRepositoryRegistry } from "./types.js";

export * from "./types.js";
export * from "./dataSourceContext.js";
export {
  createPostgresRepositoryRegistry,
  normalizeDepartmentKey,
  normalizeDocumentDigits,
} from "./postgres/PostgresRepositories.js";
export { createPostgresRelationalStore } from "./postgres/PostgresRelationalStore.js";
export { createFirebaseRepositoryRegistry } from "./firebase/FirebaseRepositories.js";

export function resolveDataSourceMode(
  override?: string,
  env: NodeJS.ProcessEnv = process.env
): DataSourceMode {
  return getActiveDataSourceMode(override, env);
}

export function createRepositoryRegistry(options?: {
  mode?: DataSourceMode;
  postgresDb?: PostgresDatabase | null;
  firebaseDb?: any;
}): IRepositoryRegistry {
  if (!options) {
    return getActiveRepositoryRegistry();
  }
  const mode = resolveDataSourceMode(options.mode);
  if (mode === "postgres") {
    const db = options.postgresDb ?? getPostgresDb();
    if (!db) {
      throw new Error(
        "DATA_SOURCE_MODE='postgres' selecionado, mas DATABASE_URL não está configurado neste ambiente."
      );
    }
    return createPostgresRepositoryRegistry(db);
  }

  return createFirebaseRepositoryRegistry(options.firebaseDb);
}
