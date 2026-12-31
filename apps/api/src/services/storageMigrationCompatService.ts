import { and, eq } from "drizzle-orm";
import {
  SUPABASE_STORAGE_BUCKETS,
  type StorageBucketId,
} from "../db/rlsCatalog.js";
import * as schema from "../db/schema.js";
import {
  authorizeBucketRead,
  createSignedDownloadUrl,
  type StorageCallerContext,
} from "./supabaseStorageService.js";

export const LEGACY_STORAGE_MAPPING_COLLECTION = "storage/objects" as const;

const KNOWN_SUPABASE_BUCKETS = new Set<string>(Object.keys(SUPABASE_STORAGE_BUCKETS));
const KNOWN_FIREBASE_BUCKETS = new Set<string>([
  "madrinha-personalizados.firebasestorage.app",
  "madrinha-personalizados.appspot.com",
]);

export interface LegacyStorageMappingEntry {
  firebasePath: string;
  bucketId: StorageBucketId;
  objectPath: string;
  canonicalUri: string;
  publicUrl: string | null;
  isPrivate: boolean;
  mime: string;
  sha256: string;
  sizeBytes: number;
  hasAlpha?: boolean;
  preservesAlpha?: boolean;
  ownerCustomerUid?: string | null;
  orderId?: string | null;
}

export interface ResolvedStorageCompatibilityResult {
  matched: boolean;
  accessMode: "public" | "signed" | "passthrough";
  bucketId: StorageBucketId | null;
  objectPath: string | null;
  canonicalUri: string | null;
  url: string;
  isPrivate: boolean;
  expiresAt?: string;
  sha256?: string;
}

export type StorageMappingLookupFn = (
  firebasePath: string
) => Promise<LegacyStorageMappingEntry | null> | LegacyStorageMappingEntry | null;

function normalizePath(input: string): string {
  return String(input || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/+/g, "/")
    .trim();
}

/**
 * Interpreta URLs legadas do Firebase Storage (`firebasestorage.googleapis.com`,
 * `storage.googleapis.com`, `gs://`), referências canônicas `supabase://<bucket>/<path>`
 * ou caminhos relativos brutos.
 */
export function extractStorageRefForCompat(rawInput: string | null | undefined): {
  kind: "firebase" | "supabase_canonical" | "supabase_public" | "external" | "empty";
  firebasePath: string | null;
  bucketId: StorageBucketId | null;
  objectPath: string | null;
} {
  const raw = String(rawInput || "").trim();
  if (!raw) {
    return { kind: "empty", firebasePath: null, bucketId: null, objectPath: null };
  }

  if (raw.startsWith("supabase://")) {
    const rest = raw.slice("supabase://".length);
    const idx = rest.indexOf("/");
    if (idx > 0) {
      const b = rest.slice(0, idx);
      const p = normalizePath(rest.slice(idx + 1));
      if (KNOWN_SUPABASE_BUCKETS.has(b) && p) {
        return {
          kind: "supabase_canonical",
          firebasePath: null,
          bucketId: b as StorageBucketId,
          objectPath: p,
        };
      }
    }
  }

  if (raw.startsWith("gs://")) {
    const rest = raw.slice("gs://".length);
    const idx = rest.indexOf("/");
    if (idx > 0) {
      return {
        kind: "firebase",
        firebasePath: normalizePath(rest.slice(idx + 1)),
        bucketId: null,
        objectPath: null,
      };
    }
  }

  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      const host = url.hostname.toLowerCase();

      if (host === "firebasestorage.googleapis.com") {
        const m = url.pathname.match(/^\/v0\/b\/([^/]+)\/o\/(.+)$/);
        if (m) {
          return {
            kind: "firebase",
            firebasePath: normalizePath(decodeURIComponent(m[2])),
            bucketId: null,
            objectPath: null,
          };
        }
      }

      if (host === "storage.googleapis.com") {
        const parts = url.pathname.replace(/^\/+/, "").split("/");
        if (parts.length >= 2) {
          const bucket = decodeURIComponent(parts[0]);
          if (KNOWN_FIREBASE_BUCKETS.has(bucket) || bucket.includes("madrinha")) {
            return {
              kind: "firebase",
              firebasePath: normalizePath(
                parts
                  .slice(1)
                  .map((s) => decodeURIComponent(s))
                  .join("/")
              ),
              bucketId: null,
              objectPath: null,
            };
          }
        }
      }

      const supaMatch = url.pathname.match(
        /^\/storage\/v1\/object\/(?:public|authenticated)\/([^/]+)\/(.+)$/
      );
      if (supaMatch && KNOWN_SUPABASE_BUCKETS.has(supaMatch[1])) {
        return {
          kind: "supabase_public",
          firebasePath: null,
          bucketId: supaMatch[1] as StorageBucketId,
          objectPath: normalizePath(decodeURIComponent(supaMatch[2])),
        };
      }

      return { kind: "external", firebasePath: null, bucketId: null, objectPath: null };
    } catch {
      return { kind: "external", firebasePath: null, bucketId: null, objectPath: null };
    }
  }

  if (raw.startsWith("data:") || raw.startsWith("blob:")) {
    return { kind: "external", firebasePath: null, bucketId: null, objectPath: null };
  }

  return {
    kind: "firebase",
    firebasePath: normalizePath(raw),
    bucketId: null,
    objectPath: null,
  };
}

/**
 * Consulta o mapeamento rastreável `storage/objects` na tabela `legacy_firebase_mappings`.
 */
export async function lookupLegacyStorageMappingInDb(
  db: {
    select: (...args: unknown[]) => unknown;
  },
  firebasePath: string
): Promise<LegacyStorageMappingEntry | null> {
  const clean = normalizePath(firebasePath);
  if (!clean) return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = await (db as any)
    .select()
    .from(schema.legacyFirebaseMappings)
    .where(
      and(
        eq(schema.legacyFirebaseMappings.firebaseCollection, LEGACY_STORAGE_MAPPING_COLLECTION),
        eq(schema.legacyFirebaseMappings.firebaseDocId, clean)
      )
    )
    .limit(1);

  const row = rows[0] as typeof schema.legacyFirebaseMappings.$inferSelect | undefined;
  if (!row || !row.metadata) return null;

  const meta = row.metadata as Record<string, unknown>;
  const bucketId = String(meta.bucketId || "") as StorageBucketId;
  const objectPath = String(meta.objectPath || "");
  if (!KNOWN_SUPABASE_BUCKETS.has(bucketId) || !objectPath) return null;

  const spec = SUPABASE_STORAGE_BUCKETS[bucketId];
  return {
    firebasePath: clean,
    bucketId,
    objectPath,
    canonicalUri: `supabase://${bucketId}/${objectPath}`,
    publicUrl: spec.publicRead && typeof meta.publicUrl === "string" ? meta.publicUrl : null,
    isPrivate: !spec.publicRead,
    mime: typeof meta.mime === "string" ? meta.mime : "application/octet-stream",
    sha256: typeof meta.sha256 === "string" ? meta.sha256 : "",
    sizeBytes: typeof meta.sizeBytes === "number" ? meta.sizeBytes : 0,
    hasAlpha: Boolean(meta.hasAlpha),
    preservesAlpha: meta.preservesAlpha !== false,
    ownerCustomerUid:
      typeof meta.ownerCustomerUid === "string" ? meta.ownerCustomerUid : null,
    orderId: typeof meta.orderId === "string" ? meta.orderId : null,
  };
}

/**
 * Resolve uma referência legada (URL Firebase, caminho Firebase ou `supabase://<bucket>/<path>`)
 * para URL pública do Supabase (buckets públicos) ou Signed URL temporária autorizada
 * (buckets privados, validando RBAC / titularidade via `authorizeBucketRead`).
 */
export async function resolveLegacyStorageReference(params: {
  rawUrlOrPath: string;
  lookup: StorageMappingLookupFn;
  caller: StorageCallerContext;
  ownerUidOverride?: string | null;
  expiresInSeconds?: number;
  baseUrl?: string;
  signingSecret?: string;
}): Promise<ResolvedStorageCompatibilityResult> {
  const parsed = extractStorageRefForCompat(params.rawUrlOrPath);

  if (parsed.kind === "empty" || parsed.kind === "external") {
    return {
      matched: false,
      accessMode: "passthrough",
      bucketId: null,
      objectPath: null,
      canonicalUri: null,
      url: params.rawUrlOrPath,
      isPrivate: false,
    };
  }

  let bucketId: StorageBucketId | null = parsed.bucketId;
  let objectPath: string | null = parsed.objectPath;
  let publicUrl: string | null =
    parsed.kind === "supabase_public" ? params.rawUrlOrPath : null;
  let ownerUid: string | null = params.ownerUidOverride ?? null;
  let sha256: string | undefined;

  if (parsed.kind === "firebase" && parsed.firebasePath) {
    const entry = await params.lookup(parsed.firebasePath);
    if (!entry) {
      return {
        matched: false,
        accessMode: "passthrough",
        bucketId: null,
        objectPath: null,
        canonicalUri: null,
        url: params.rawUrlOrPath,
        isPrivate: false,
      };
    }
    bucketId = entry.bucketId;
    objectPath = entry.objectPath;
    publicUrl = entry.publicUrl;
    ownerUid = ownerUid ?? entry.ownerCustomerUid ?? null;
    sha256 = entry.sha256;
  }

  if (!bucketId || !objectPath) {
    return {
      matched: false,
      accessMode: "passthrough",
      bucketId: null,
      objectPath: null,
      canonicalUri: null,
      url: params.rawUrlOrPath,
      isPrivate: false,
    };
  }

  const spec = SUPABASE_STORAGE_BUCKETS[bucketId];
  const canonicalUri = `supabase://${bucketId}/${objectPath}`;

  if (spec.publicRead) {
    const base = (params.baseUrl || "https://staging-sim.supabase.co").replace(/\/+$/, "");
    const encodedPath = objectPath
      .split("/")
      .map((s) => encodeURIComponent(s))
      .join("/");
    const resolvedPublicUrl =
      publicUrl || `${base}/storage/v1/object/public/${bucketId}/${encodedPath}`;
    return {
      matched: true,
      accessMode: "public",
      bucketId,
      objectPath,
      canonicalUri,
      url: resolvedPublicUrl,
      isPrivate: false,
      sha256,
    };
  }

  // Bucket privado: exige autorização explícita (RBAC ou titularidade) e emite Signed URL temporária!
  authorizeBucketRead(bucketId, objectPath, params.caller);

  const signed = await createSignedDownloadUrl({
    bucketId,
    objectPath,
    caller: params.caller,
    expiresInSeconds: params.expiresInSeconds,
  });

  return {
    matched: true,
    accessMode: "signed",
    bucketId,
    objectPath,
    canonicalUri,
    url: signed.signedUrl,
    isPrivate: true,
    expiresAt: signed.expiresAt,
    sha256,
  };
}
