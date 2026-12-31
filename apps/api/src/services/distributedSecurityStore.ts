import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { getPostgresPool } from "../db/index.js";
import { dbAdmin, hasAdminCredentials } from "../config/firebaseAdmin.js";
import { logSafeWarn } from "../utils/safeLogger.js";

export interface SecuritySqlExecutor {
  query: (sqlText: string, params?: unknown[]) => Promise<{ rows: any[] }>;
}

export interface DistributedRateLimitResult {
  allowed: boolean;
  count: number;
  remaining: number;
  retryAfterSeconds: number;
  lockedUntilMs: number | null;
}

export interface PinLockStatusResult {
  locked: boolean;
  retryAfterSeconds: number;
  lockedUntilMs: number | null;
}

const FIRESTORE_REVOKED_COLLECTION = "security_revoked_tokens";
const FIRESTORE_RATELIMIT_COLLECTION = "security_rate_limits";

// L1 local caches (strictly acceleration; shared persistent storage is authoritative)
const l1RevokedTokens = new Map<string, number>();
const fallbackMemoryRateLimits = new Map<
  string,
  { scope: string; count: number; windowResetAtMs: number; lockedUntilMs: number | null }
>();

let customSqlExecutorForTests: SecuritySqlExecutor | null = null;
let disableFirestoreForTests = false;
let localInstanceId = "default";

export function configureSecurityStoreForTests(
  options: {
    sqlExecutor?: SecuritySqlExecutor | null;
    disableFirestore?: boolean;
    instanceId?: string;
  } | null
): void {
  if (!options) {
    customSqlExecutorForTests = null;
    disableFirestoreForTests = false;
    localInstanceId = "default";
    return;
  }
  if (options.sqlExecutor !== undefined) {
    customSqlExecutorForTests = options.sqlExecutor;
  }
  if (options.disableFirestore !== undefined) {
    disableFirestoreForTests = options.disableFirestore;
  }
  if (options.instanceId !== undefined) {
    localInstanceId = options.instanceId;
  }
}

export function clearLocalSecurityCacheForTests(options?: {
  clearFallbackMemory?: boolean;
  instanceId?: string;
}): void {
  l1RevokedTokens.clear();
  if (options?.clearFallbackMemory) {
    fallbackMemoryRateLimits.clear();
  }
  if (options?.instanceId) {
    localInstanceId = options.instanceId;
  }
}

export function getSecurityStoreRuntimeInfo() {
  const sqlExec = resolveSqlExecutor();
  return {
    instanceId: localInstanceId,
    backend: sqlExec
      ? "postgres"
      : !disableFirestoreForTests && hasAdminCredentials
        ? "firestore"
        : "memory_fallback",
  };
}

function resolveSqlExecutor(): SecuritySqlExecutor | null {
  if (customSqlExecutorForTests) return customSqlExecutorForTests;
  if (process.env.DATABASE_URL?.trim() || process.env.SQL_HOST?.trim()) {
    try {
      const pool = getPostgresPool();
      if (pool) return pool;
    } catch (err) {
      logSafeWarn("DistributedSecurityStore", "Falha ao obter pool PostgreSQL para store de segurança.", err);
    }
  }
  return null;
}

function hashBucketKey(prefix: string, rawKey: string): string {
  return `${prefix}:${crypto.createHash("sha256").update(rawKey, "utf8").digest("hex").slice(0, 40)}`;
}

function pruneFallbackCaches(nowMs: number): void {
  if (l1RevokedTokens.size > 5000) {
    for (const [key, exp] of l1RevokedTokens.entries()) {
      if (nowMs > exp) l1RevokedTokens.delete(key);
    }
  }
  if (fallbackMemoryRateLimits.size > 5000) {
    for (const [key, entry] of fallbackMemoryRateLimits.entries()) {
      if (
        nowMs > entry.windowResetAtMs &&
        (!entry.lockedUntilMs || nowMs > entry.lockedUntilMs)
      ) {
        fallbackMemoryRateLimits.delete(key);
      }
    }
  }
}

// ============================================================================
// TOKEN REVOCATION (DISTRIBUTED ACROSS SERVERLESS INSTANCES)
// ============================================================================

export async function revokeTokenJtiDistributed(params: {
  jti: string;
  expiresAtMs: number;
  revokedBy?: string;
  reason?: string;
}): Promise<void> {
  const jti = String(params.jti || "").trim();
  if (!jti) return;

  const expiresAtMs =
    Number.isFinite(params.expiresAtMs) && params.expiresAtMs > Date.now()
      ? params.expiresAtMs
      : Date.now() + 24 * 60 * 60 * 1000;
  const expiresIso = new Date(expiresAtMs).toISOString();

  l1RevokedTokens.set(jti, expiresAtMs);

  const sqlExec = resolveSqlExecutor();
  if (sqlExec) {
    try {
      await sqlExec.query(
        `INSERT INTO "app_security"."security_revoked_tokens" ("jti", "expires_at", "revoked_by", "reason")
         VALUES ($1, $2::timestamptz, $3, $4)
         ON CONFLICT ("jti") DO UPDATE SET
           "expires_at" = GREATEST("app_security"."security_revoked_tokens"."expires_at", EXCLUDED."expires_at"),
           "reason" = COALESCE(EXCLUDED."reason", "app_security"."security_revoked_tokens"."reason")`,
        [
          jti,
          expiresIso,
          params.revokedBy ? String(params.revokedBy).slice(0, 120) : null,
          params.reason ? String(params.reason).slice(0, 120) : null,
        ]
      );
      return;
    } catch (err) {
      logSafeWarn("DistributedSecurityStore", "Falha ao persistir revogação JTI no PostgreSQL.", err);
    }
  }

  if (!disableFirestoreForTests && hasAdminCredentials) {
    try {
      await dbAdmin.collection(FIRESTORE_REVOKED_COLLECTION).doc(jti).set(
        {
          jti,
          expiresAtMs,
          expiresAt: expiresIso,
          revokedAt: new Date().toISOString(),
          reason: params.reason || "session_revoked",
        },
        { merge: true }
      );
      return;
    } catch (err) {
      logSafeWarn("DistributedSecurityStore", "Falha ao persistir revogação JTI no Firestore.", err);
    }
  }
}

export async function isTokenJtiRevokedDistributed(jti: string): Promise<boolean> {
  const cleanJti = String(jti || "").trim();
  if (!cleanJti) return false;

  const nowMs = Date.now();
  pruneFallbackCaches(nowMs);

  const cachedExp = l1RevokedTokens.get(cleanJti);
  if (cachedExp !== undefined) {
    if (nowMs <= cachedExp) return true;
    l1RevokedTokens.delete(cleanJti);
  }

  const sqlExec = resolveSqlExecutor();
  if (sqlExec) {
    try {
      const result = await sqlExec.query(
        `SELECT "expires_at" FROM "app_security"."security_revoked_tokens"
         WHERE "jti" = $1 AND "expires_at" > NOW()
         LIMIT 1`,
        [cleanJti]
      );
      if (result.rows.length > 0) {
        const expMs = Date.parse(String(result.rows[0].expires_at));
        l1RevokedTokens.set(cleanJti, Number.isFinite(expMs) ? expMs : nowMs + 3600_000);
        return true;
      }
      return false;
    } catch (err) {
      logSafeWarn("DistributedSecurityStore", "Falha ao consultar revogação JTI no PostgreSQL.", err);
    }
  }

  if (!disableFirestoreForTests && hasAdminCredentials) {
    try {
      const snap = await dbAdmin.collection(FIRESTORE_REVOKED_COLLECTION).doc(cleanJti).get();
      if (snap.exists) {
        const expMs = Number(snap.data()?.expiresAtMs || 0);
        if (expMs > nowMs) {
          l1RevokedTokens.set(cleanJti, expMs);
          return true;
        }
      }
      return false;
    } catch (err) {
      logSafeWarn("DistributedSecurityStore", "Falha ao consultar revogação JTI no Firestore.", err);
    }
  }

  return false;
}

// ============================================================================
// ATOMIC DISTRIBUTED RATE LIMITING & PIN BRUTE-FORCE LOCKOUT
// ============================================================================

export async function consumeDistributedRateLimit(params: {
  bucketKey: string;
  scope: string;
  maxAttempts: number;
  windowMs: number;
  lockDurationMs?: number;
  increment?: boolean;
}): Promise<DistributedRateLimitResult> {
  const nowMs = Date.now();
  const safeKey = String(params.bucketKey || "").trim();
  const scope = String(params.scope || "generic").trim();
  const maxAttempts = Math.max(1, Math.floor(params.maxAttempts));
  const windowMs = Math.max(1000, Math.floor(params.windowMs));
  const lockDurationMs = Math.max(0, Math.floor(params.lockDurationMs || 0));
  const increment = params.increment !== false;

  const sqlExec = resolveSqlExecutor();
  if (sqlExec) {
    try {
      if (!increment) {
        const readRes = await sqlExec.query(
          `SELECT "attempt_count", "window_reset_at", "locked_until"
           FROM "app_security"."security_rate_limits"
           WHERE "bucket_key" = $1
           LIMIT 1`,
          [safeKey]
        );
        if (readRes.rows.length === 0) {
          return {
            allowed: true,
            count: 0,
            remaining: maxAttempts,
            retryAfterSeconds: 0,
            lockedUntilMs: null,
          };
        }
        const row = readRes.rows[0];
        const lockedMs = row.locked_until ? Date.parse(String(row.locked_until)) : 0;
        const resetMs = Date.parse(String(row.window_reset_at));
        if (lockedMs > nowMs) {
          return {
            allowed: false,
            count: Number(row.attempt_count || maxAttempts),
            remaining: 0,
            retryAfterSeconds: Math.max(1, Math.ceil((lockedMs - nowMs) / 1000)),
            lockedUntilMs: lockedMs,
          };
        }
        if (!Number.isFinite(resetMs) || resetMs <= nowMs) {
          return {
            allowed: true,
            count: 0,
            remaining: maxAttempts,
            retryAfterSeconds: 0,
            lockedUntilMs: null,
          };
        }
        const count = Number(row.attempt_count || 0);
        return {
          allowed: count < maxAttempts,
          count,
          remaining: Math.max(0, maxAttempts - count),
          retryAfterSeconds: count >= maxAttempts ? Math.max(1, Math.ceil((resetMs - nowMs) / 1000)) : 0,
          lockedUntilMs: null,
        };
      }

      const nextWindowIso = new Date(nowMs + windowMs).toISOString();
      const lockSeconds = lockDurationMs > 0 ? lockDurationMs / 1000 : 0;
      const upsertRes = await sqlExec.query(
        `INSERT INTO "app_security"."security_rate_limits"
           ("bucket_key", "scope", "attempt_count", "window_reset_at", "locked_until", "updated_at")
         VALUES ($1, $2, 1, $3::timestamptz,
           CASE WHEN 1 >= $4 AND $5 > 0 THEN NOW() + ($5 * INTERVAL '1 second') ELSE NULL END,
           NOW())
         ON CONFLICT ("bucket_key") DO UPDATE SET
           "scope" = EXCLUDED."scope",
           "attempt_count" = CASE
             WHEN "app_security"."security_rate_limits"."locked_until" IS NOT NULL
                  AND "app_security"."security_rate_limits"."locked_until" > NOW()
               THEN "app_security"."security_rate_limits"."attempt_count" + 1
             WHEN "app_security"."security_rate_limits"."window_reset_at" <= NOW()
               THEN 1
             ELSE "app_security"."security_rate_limits"."attempt_count" + 1
           END,
           "window_reset_at" = CASE
             WHEN "app_security"."security_rate_limits"."locked_until" IS NOT NULL
                  AND "app_security"."security_rate_limits"."locked_until" > NOW()
               THEN "app_security"."security_rate_limits"."window_reset_at"
             WHEN "app_security"."security_rate_limits"."window_reset_at" <= NOW()
               THEN EXCLUDED."window_reset_at"
             ELSE "app_security"."security_rate_limits"."window_reset_at"
           END,
           "locked_until" = CASE
             WHEN "app_security"."security_rate_limits"."locked_until" IS NOT NULL
                  AND "app_security"."security_rate_limits"."locked_until" > NOW()
               THEN "app_security"."security_rate_limits"."locked_until"
             WHEN $5 > 0 AND (
               CASE
                 WHEN "app_security"."security_rate_limits"."window_reset_at" <= NOW() THEN 1
                 ELSE "app_security"."security_rate_limits"."attempt_count" + 1
               END
             ) >= $4
               THEN NOW() + ($5 * INTERVAL '1 second')
             ELSE NULL
           END,
           "updated_at" = NOW()
         RETURNING "attempt_count", "window_reset_at", "locked_until"`,
        [safeKey, scope, nextWindowIso, maxAttempts, lockSeconds]
      );

      const row = upsertRes.rows[0];
      const count = Number(row?.attempt_count || 1);
      const resetMs = Date.parse(String(row?.window_reset_at || nextWindowIso));
      const lockedMs = row?.locked_until ? Date.parse(String(row.locked_until)) : 0;

      if (lockedMs > nowMs) {
        return {
          allowed: false,
          count,
          remaining: 0,
          retryAfterSeconds: Math.max(1, Math.ceil((lockedMs - nowMs) / 1000)),
          lockedUntilMs: lockedMs,
        };
      }

      const allowed = count <= maxAttempts;
      return {
        allowed,
        count,
        remaining: Math.max(0, maxAttempts - count),
        retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((resetMs - nowMs) / 1000)),
        lockedUntilMs: null,
      };
    } catch (err) {
      logSafeWarn("DistributedSecurityStore", "Falha ao atualizar rate limit no PostgreSQL.", err);
    }
  }

  if (!disableFirestoreForTests && hasAdminCredentials) {
    try {
      const docRef = dbAdmin.collection(FIRESTORE_RATELIMIT_COLLECTION).doc(safeKey);
      const outcome = await dbAdmin.runTransaction(async (tx) => {
        const snap = await tx.get(docRef);
        const existing = snap.exists ? (snap.data() as Record<string, any>) : null;
        const existingLockedMs = Number(existing?.lockedUntilMs || 0);
        const existingResetMs = Number(existing?.windowResetAtMs || 0);

        if (existingLockedMs > nowMs) {
          return {
            allowed: false,
            count: Number(existing?.attemptCount || maxAttempts),
            remaining: 0,
            retryAfterSeconds: Math.max(1, Math.ceil((existingLockedMs - nowMs) / 1000)),
            lockedUntilMs: existingLockedMs,
          };
        }

        if (!increment) {
          if (!existing || existingResetMs <= nowMs) {
            return {
              allowed: true,
              count: 0,
              remaining: maxAttempts,
              retryAfterSeconds: 0,
              lockedUntilMs: null,
            };
          }
          const count = Number(existing.attemptCount || 0);
          return {
            allowed: count < maxAttempts,
            count,
            remaining: Math.max(0, maxAttempts - count),
            retryAfterSeconds:
              count >= maxAttempts ? Math.max(1, Math.ceil((existingResetMs - nowMs) / 1000)) : 0,
            lockedUntilMs: null,
          };
        }

        const isExpiredWindow = !existing || existingResetMs <= nowMs;
        const nextCount = isExpiredWindow ? 1 : Number(existing.attemptCount || 0) + 1;
        const nextResetMs = isExpiredWindow ? nowMs + windowMs : existingResetMs;
        const nextLockedMs =
          lockDurationMs > 0 && nextCount >= maxAttempts ? nowMs + lockDurationMs : null;

        tx.set(docRef, {
          bucketKey: safeKey,
          scope,
          attemptCount: nextCount,
          windowResetAtMs: nextResetMs,
          lockedUntilMs: nextLockedMs,
          updatedAt: new Date(nowMs).toISOString(),
        });

        if (nextLockedMs && nextLockedMs > nowMs) {
          return {
            allowed: false,
            count: nextCount,
            remaining: 0,
            retryAfterSeconds: Math.max(1, Math.ceil((nextLockedMs - nowMs) / 1000)),
            lockedUntilMs: nextLockedMs,
          };
        }

        const allowed = nextCount <= maxAttempts;
        return {
          allowed,
          count: nextCount,
          remaining: Math.max(0, maxAttempts - nextCount),
          retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((nextResetMs - nowMs) / 1000)),
          lockedUntilMs: null,
        };
      });
      return outcome;
    } catch (err) {
      logSafeWarn("DistributedSecurityStore", "Falha ao atualizar rate limit no Firestore.", err);
    }
  }

  // Fallback in-memory bucket (isolated dev / no DB configured)
  pruneFallbackCaches(nowMs);
  const current = fallbackMemoryRateLimits.get(safeKey);
  if (current?.lockedUntilMs && current.lockedUntilMs > nowMs) {
    return {
      allowed: false,
      count: current.count,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((current.lockedUntilMs - nowMs) / 1000)),
      lockedUntilMs: current.lockedUntilMs,
    };
  }

  if (!increment) {
    if (!current || current.windowResetAtMs <= nowMs) {
      return {
        allowed: true,
        count: 0,
        remaining: maxAttempts,
        retryAfterSeconds: 0,
        lockedUntilMs: null,
      };
    }
    return {
      allowed: current.count < maxAttempts,
      count: current.count,
      remaining: Math.max(0, maxAttempts - current.count),
      retryAfterSeconds:
        current.count >= maxAttempts
          ? Math.max(1, Math.ceil((current.windowResetAtMs - nowMs) / 1000))
          : 0,
      lockedUntilMs: null,
    };
  }

  const isExpired = !current || current.windowResetAtMs <= nowMs;
  const nextCount = isExpired ? 1 : current.count + 1;
  const nextResetMs = isExpired ? nowMs + windowMs : current.windowResetAtMs;
  const nextLockedMs =
    lockDurationMs > 0 && nextCount >= maxAttempts ? nowMs + lockDurationMs : null;

  fallbackMemoryRateLimits.set(safeKey, {
    scope,
    count: nextCount,
    windowResetAtMs: nextResetMs,
    lockedUntilMs: nextLockedMs,
  });

  if (nextLockedMs && nextLockedMs > nowMs) {
    return {
      allowed: false,
      count: nextCount,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((nextLockedMs - nowMs) / 1000)),
      lockedUntilMs: nextLockedMs,
    };
  }

  const allowed = nextCount <= maxAttempts;
  return {
    allowed,
    count: nextCount,
    remaining: Math.max(0, maxAttempts - nextCount),
    retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((nextResetMs - nowMs) / 1000)),
    lockedUntilMs: null,
  };
}

export async function clearDistributedRateLimitBucket(bucketKey: string): Promise<void> {
  const safeKey = String(bucketKey || "").trim();
  if (!safeKey) return;

  fallbackMemoryRateLimits.delete(safeKey);

  const sqlExec = resolveSqlExecutor();
  if (sqlExec) {
    try {
      await sqlExec.query(
        `DELETE FROM "app_security"."security_rate_limits" WHERE "bucket_key" = $1`,
        [safeKey]
      );
    } catch (err) {
      logSafeWarn("DistributedSecurityStore", "Falha ao limpar bucket de rate limit no PostgreSQL.", err);
    }
  }

  if (!disableFirestoreForTests && hasAdminCredentials) {
    try {
      await dbAdmin.collection(FIRESTORE_RATELIMIT_COLLECTION).doc(safeKey).delete();
    } catch (err) {
      logSafeWarn("DistributedSecurityStore", "Falha ao limpar bucket de rate limit no Firestore.", err);
    }
  }
}

export async function clearAllPinRateLimitsDistributed(): Promise<void> {
  for (const key of Array.from(fallbackMemoryRateLimits.keys())) {
    if (key.startsWith("pin:")) {
      fallbackMemoryRateLimits.delete(key);
    }
  }

  const sqlExec = resolveSqlExecutor();
  if (sqlExec) {
    try {
      await sqlExec.query(
        `DELETE FROM "app_security"."security_rate_limits" WHERE "scope" = 'admin_pin'`
      );
    } catch (err) {
      logSafeWarn("DistributedSecurityStore", "Falha ao limpar rate limits de PIN no PostgreSQL.", err);
    }
  }
}

export function extractRequestRateLimitIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return String(req.ip || req.socket?.remoteAddress || "unknown").trim();
}

export function createDistributedRateLimiter(options: {
  scope: string;
  maxRequests: number;
  windowMs: number;
  lockDurationMs?: number;
  errorCode?: string;
  errorMessage?: string;
  keyResolver?: (req: Request) => string;
}) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rawKey = options.keyResolver
        ? options.keyResolver(req)
        : extractRequestRateLimitIp(req);
      const bucketKey = hashBucketKey(`api_${options.scope}`, rawKey);
      const outcome = await consumeDistributedRateLimit({
        bucketKey,
        scope: `api_${options.scope}`,
        maxAttempts: options.maxRequests,
        windowMs: options.windowMs,
        lockDurationMs: options.lockDurationMs,
      });

      res.setHeader("X-RateLimit-Limit", String(options.maxRequests));
      res.setHeader("X-RateLimit-Remaining", String(outcome.remaining));

      if (!outcome.allowed) {
        res.setHeader("Retry-After", String(outcome.retryAfterSeconds));
        res.status(429).json({
          success: false,
          code: options.errorCode || "RATE_LIMIT_EXCEEDED",
          retryAfterSeconds: outcome.retryAfterSeconds,
          error:
            options.errorMessage ||
            "Muitas requisições em pouco tempo. Aguarde alguns instantes e tente novamente.",
        });
        return;
      }

      next();
    } catch (err) {
      logSafeWarn("DistributedRateLimiter", `Falha ao aplicar rate limit em ${options.scope}.`, err);
      next();
    }
  };
}
