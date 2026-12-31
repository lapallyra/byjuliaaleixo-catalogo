import { defineConfig } from "drizzle-kit";
import * as dotenv from "dotenv";
import { resolvePostgresSslConfig } from "../config/securityConfig.js";

dotenv.config();

const databaseUrl = process.env.DATABASE_URL?.trim();
const sqlHost = process.env.SQL_HOST?.trim();
const sqlDbName = process.env.SQL_DB_NAME?.trim();
const sqlUser = process.env.SQL_ADMIN_USER?.trim() || process.env.SQL_USER?.trim();
const sqlPassword = process.env.SQL_ADMIN_PASSWORD?.trim() || process.env.SQL_PASSWORD?.trim();

const resolvedSsl = resolvePostgresSslConfig({ databaseUrl, sqlHost });

const dbCredentials = databaseUrl
  ? {
      url: resolvedSsl.connectionString || databaseUrl,
      ssl: resolvedSsl.ssl,
    }
  : {
      host: sqlHost || "localhost",
      user: sqlUser || "postgres",
      password: sqlPassword || "",
      database: sqlDbName || "postgres",
      ssl: resolvedSsl.ssl,
    };

export default defineConfig({
  schema: "./apps/api/src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  schemaFilter: ["public"],
  dbCredentials,
  verbose: true,
  strict: true,
});
