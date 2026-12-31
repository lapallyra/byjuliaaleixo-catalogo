import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";
import * as schema from "./schema.js";
import { resolvePostgresSslConfig } from "../config/securityConfig.js";
import { logSafeWarn } from "../utils/safeLogger.js";

export type PostgresDatabase = NodePgDatabase<typeof schema>;

let poolInstance: Pool | null = null;
let dbInstance: PostgresDatabase | null = null;
let dbMode: "database_url" | "legacy_sql_host" | "unconfigured" = "unconfigured";
let lastTlsValidationStatus = false;

function resolvePoolConfig(): PoolConfig | null {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    const sslResolved = resolvePostgresSslConfig({ databaseUrl });
    dbMode = "database_url";
    lastTlsValidationStatus = sslResolved.validatesCertificate;
    return {
      connectionString: sslResolved.connectionString || databaseUrl,
      ssl: sslResolved.ssl,
      max: Number(process.env.DATABASE_POOL_MAX) || 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
    };
  }

  const sqlHost = process.env.SQL_HOST?.trim();
  if (sqlHost) {
    const sslResolved = resolvePostgresSslConfig({ sqlHost });
    dbMode = "legacy_sql_host";
    lastTlsValidationStatus = sslResolved.validatesCertificate;
    return {
      host: sqlHost,
      user: process.env.SQL_USER?.trim(),
      password: process.env.SQL_PASSWORD?.trim(),
      database: process.env.SQL_DB_NAME?.trim(),
      ssl: sslResolved.ssl,
      connectionTimeoutMillis: 15_000,
    };
  }

  dbMode = "unconfigured";
  lastTlsValidationStatus = false;
  return null;
}

function initPostgresDb(): PostgresDatabase | null {
  if (dbInstance) return dbInstance;
  const config = resolvePoolConfig();
  if (!config) return null;

  poolInstance = new Pool(config);
  poolInstance.on("connect", (client) => {
    void client.query("SET TIME ZONE 'America/Sao_Paulo'").catch((err) => {
      logSafeWarn("PostgresPool", "Falha ao definir timezone America/Sao_Paulo na conexão.", err);
    });
  });
  poolInstance.on("error", (err) => {
    logSafeWarn("PostgresPool", "Erro inesperado em cliente ocioso do pool PostgreSQL.", err);
  });

  dbInstance = drizzle(poolInstance, { schema });
  return dbInstance;
}

export function getPostgresDb(): PostgresDatabase | null {
  return initPostgresDb();
}

export function getPostgresPool(): Pool | null {
  initPostgresDb();
  return poolInstance;
}

export function getPostgresConnectionDiagnostic() {
  initPostgresDb();
  return {
    configured: Boolean(dbInstance),
    mode: dbMode,
    timezone: "America/Sao_Paulo",
    sslEnabled: Boolean(dbInstance) && lastTlsValidationStatus,
    tlsCertificateValidated: lastTlsValidationStatus,
  };
}

// Mantém compatibilidade com importações existentes sem falhar quando DATABASE_URL ainda não está configurado.
export const db: PostgresDatabase = new Proxy({} as PostgresDatabase, {
  get(_target, prop) {
    const instance = initPostgresDb();
    if (!instance) {
      throw new Error(
        "PostgreSQL não configurado neste ambiente (DATABASE_URL ausente). O Firebase permanece ativo como fonte principal."
      );
    }
    return (instance as unknown as Record<string | symbol, unknown>)[prop];
  },
});

export { schema };
