import fs from "node:fs";
import path from "node:path";
import {
  SUPABASE_STORAGE_BUCKETS,
  type StorageBucketId,
} from "../../apps/api/src/db/rlsCatalog.js";
import { safeResolveInside, sha256Buffer } from "../backup/serializer.js";
import type {
  StorageAdapterHeadResult,
  StorageDestinationAdapter,
} from "./types.js";

const ALL_BUCKET_IDS = Object.keys(SUPABASE_STORAGE_BUCKETS) as StorageBucketId[];

/**
 * Adaptador local determinístico para validação experimental / sintética
 * sem necessidade de credenciais externas. Escreve os bytes brutos exatos
 * em uma árvore isolada por bucket e permite leitura de volta (readback)
 * para verificação SHA-256 byte a byte.
 */
export class LocalFilesystemSupabaseAdapter implements StorageDestinationAdapter {
  public readonly kind = "local-filesystem" as const;
  public readonly basePublicUrl: string;
  public readonly rootDir: string;
  private readonly metaRootDir: string;
  public uploadCallsCount = 0;

  constructor(params: { rootDir: string; basePublicUrl?: string }) {
    this.rootDir = path.resolve(params.rootDir);
    this.metaRootDir = path.join(this.rootDir, ".meta");
    this.basePublicUrl = (
      params.basePublicUrl || "https://staging-sim.supabase.co"
    ).replace(/\/+$/, "");
  }

  public async ensureBuckets(): Promise<void> {
    fs.mkdirSync(this.rootDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(this.metaRootDir, { recursive: true, mode: 0o700 });
    for (const bucketId of ALL_BUCKET_IDS) {
      fs.mkdirSync(path.join(this.rootDir, bucketId), { recursive: true, mode: 0o700 });
      fs.mkdirSync(path.join(this.metaRootDir, bucketId), { recursive: true, mode: 0o700 });
    }
  }

  public resolveLocalObjectPath(bucketId: StorageBucketId, objectPath: string): string {
    return safeResolveInside(path.join(this.rootDir, bucketId), objectPath);
  }

  private resolveLocalMetaPath(bucketId: StorageBucketId, objectPath: string): string {
    return safeResolveInside(path.join(this.metaRootDir, bucketId), `${objectPath}.json`);
  }

  public async headObject(
    bucketId: StorageBucketId,
    objectPath: string
  ): Promise<StorageAdapterHeadResult> {
    const abs = this.resolveLocalObjectPath(bucketId, objectPath);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      return { exists: false, sizeBytes: null, sha256: null, contentType: null };
    }
    const metaAbs = this.resolveLocalMetaPath(bucketId, objectPath);
    let contentType: string | null = null;
    let sha256: string | null = null;
    if (fs.existsSync(metaAbs)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(metaAbs, "utf8")) as {
          contentType?: string;
          sha256?: string;
        };
        contentType = parsed.contentType ?? null;
        sha256 = parsed.sha256 ?? null;
      } catch {
        // Fallback para cálculo real do disco abaixo
      }
    }
    const buf = fs.readFileSync(abs);
    return {
      exists: true,
      sizeBytes: buf.length,
      sha256: sha256 || sha256Buffer(buf),
      contentType,
    };
  }

  public async putObject(params: {
    bucketId: StorageBucketId;
    objectPath: string;
    buffer: Buffer;
    contentType: string;
    sha256: string;
    metadata?: Record<string, string>;
  }): Promise<{ etag?: string | null; sizeBytes: number }> {
    const abs = this.resolveLocalObjectPath(params.bucketId, params.objectPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true, mode: 0o700 });
    const tmpAbs = `${abs}.tmp-${process.pid}-${Date.now()}`;
    // Escrita atômica preservando 100% os bytes originais sem qualquer recompressão
    fs.writeFileSync(tmpAbs, params.buffer, { mode: 0o600 });
    fs.renameSync(tmpAbs, abs);

    const metaAbs = this.resolveLocalMetaPath(params.bucketId, params.objectPath);
    fs.mkdirSync(path.dirname(metaAbs), { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      metaAbs,
      JSON.stringify(
        {
          bucketId: params.bucketId,
          objectPath: params.objectPath,
          contentType: params.contentType,
          sizeBytes: params.buffer.length,
          sha256: params.sha256,
          metadata: params.metadata || {},
          uploadedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      { mode: 0o600 }
    );

    this.uploadCallsCount += 1;
    return {
      etag: `"${params.sha256.slice(0, 32)}"`,
      sizeBytes: params.buffer.length,
    };
  }

  public async readObjectBytes(
    bucketId: StorageBucketId,
    objectPath: string
  ): Promise<Buffer> {
    const abs = this.resolveLocalObjectPath(bucketId, objectPath);
    return fs.readFileSync(abs);
  }

  public buildPublicUrl(bucketId: StorageBucketId, objectPath: string): string | null {
    const spec = SUPABASE_STORAGE_BUCKETS[bucketId];
    if (!spec.publicRead) return null;
    const encodedPath = objectPath
      .split("/")
      .map((s) => encodeURIComponent(s))
      .join("/");
    return `${this.basePublicUrl}/storage/v1/object/public/${bucketId}/${encodedPath}`;
  }
}

export interface RemoteSupabaseStagingConfig {
  supabaseUrl: string;
  serviceRoleKey: string;
  confirmStaging: boolean;
  dryRun: boolean;
}

/**
 * Valida explicitamente que o destino remoto é um ambiente staging autorizado
 * e impede execução acidental contra ambientes não autorizados.
 */
export function assertSafeSupabaseStagingConfig(
  cfg: RemoteSupabaseStagingConfig
): { supabaseUrl: string; serviceRoleKey: string } {
  const supabaseUrl = String(cfg.supabaseUrl || "").trim().replace(/\/+$/, "");
  const serviceRoleKey = String(cfg.serviceRoleKey || "").trim();

  if (!cfg.dryRun && !cfg.confirmStaging) {
    throw new Error(
      "Bloqueio de segurança: migração para Supabase Storage remoto exige a flag explícita --confirm-staging."
    );
  }

  if (!supabaseUrl) {
    throw new Error(
      "Configuração obrigatória ausente: defina SUPABASE_URL (ou STAGING_SUPABASE_URL) para migração remota."
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(supabaseUrl);
  } catch {
    throw new Error(`SUPABASE_URL inválida: ${supabaseUrl}`);
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Bloqueio TLS/SSL: SUPABASE_URL remota deve usar HTTPS obrigatoriamente.");
  }

  if (!cfg.dryRun && !serviceRoleKey) {
    throw new Error(
      "Configuração obrigatória ausente: defina SUPABASE_SERVICE_ROLE_KEY (ou STAGING_SUPABASE_SERVICE_ROLE_KEY)."
    );
  }

  const hostLower = parsed.hostname.toLowerCase();
  if (
    hostLower.includes("firebasestorage") ||
    hostLower.includes("googleapis.com")
  ) {
    throw new Error(
      "Bloqueio de segurança: o destino de migração não pode apontar para o Firebase Storage ativo."
    );
  }

  return { supabaseUrl, serviceRoleKey };
}

/**
 * Adaptador oficial para envio ao Supabase Storage em ambiente staging isolado.
 * Envia o Buffer original byte a byte (x-upsert: true), sem reprocessamento de imagem,
 * e permite verificação pós-upload via leitura autenticada.
 */
export class RemoteSupabaseStorageAdapter implements StorageDestinationAdapter {
  public readonly kind = "supabase-remote" as const;
  public readonly basePublicUrl: string;
  private readonly serviceRoleKey: string;

  constructor(config: RemoteSupabaseStagingConfig) {
    const validated = assertSafeSupabaseStagingConfig(config);
    this.basePublicUrl = validated.supabaseUrl;
    this.serviceRoleKey = validated.serviceRoleKey;
  }

  private authHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      apikey: this.serviceRoleKey,
      Authorization: `Bearer ${this.serviceRoleKey}`,
      ...extra,
    };
  }

  private encodeObjectPath(objectPath: string): string {
    return objectPath
      .split("/")
      .map((s) => encodeURIComponent(s))
      .join("/");
  }

  public async ensureBuckets(): Promise<void> {
    const listRes = await fetch(`${this.basePublicUrl}/storage/v1/bucket`, {
      method: "GET",
      headers: this.authHeaders(),
    });
    if (!listRes.ok) {
      throw new Error(
        `Falha ao listar buckets no Supabase Storage (${listRes.status}): ${await listRes.text()}`
      );
    }
    const existing = (await listRes.json()) as Array<{ id: string }>;
    const existingIds = new Set(existing.map((b) => b.id));

    for (const bucketId of ALL_BUCKET_IDS) {
      const spec = SUPABASE_STORAGE_BUCKETS[bucketId];
      if (existingIds.has(bucketId)) continue;

      const createRes = await fetch(`${this.basePublicUrl}/storage/v1/bucket`, {
        method: "POST",
        headers: this.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          id: bucketId,
          name: bucketId,
          public: spec.publicRead,
          file_size_limit: spec.maxSizeBytes,
          allowed_mime_types: [...spec.allowedMimeTypes],
        }),
      });
      if (!createRes.ok) {
        throw new Error(
          `Falha ao provisionar bucket '${bucketId}' no Supabase Storage (${createRes.status}): ${await createRes.text()}`
        );
      }
    }
  }

  public async headObject(
    bucketId: StorageBucketId,
    objectPath: string
  ): Promise<StorageAdapterHeadResult> {
    const encoded = this.encodeObjectPath(objectPath);
    const res = await fetch(
      `${this.basePublicUrl}/storage/v1/object/info/authenticated/${bucketId}/${encoded}`,
      {
        method: "GET",
        headers: this.authHeaders(),
      }
    );

    if (res.status === 404 || res.status === 400) {
      return { exists: false, sizeBytes: null, sha256: null, contentType: null };
    }
    if (!res.ok) {
      return { exists: false, sizeBytes: null, sha256: null, contentType: null };
    }

    const info = (await res.json()) as {
      size?: number;
      contentType?: string;
      metadata?: { size?: number; mimetype?: string; sha256?: string };
    };
    return {
      exists: true,
      sizeBytes: info.size ?? info.metadata?.size ?? null,
      sha256: info.metadata?.sha256 ?? null,
      contentType: info.contentType ?? info.metadata?.mimetype ?? null,
    };
  }

  public async putObject(params: {
    bucketId: StorageBucketId;
    objectPath: string;
    buffer: Buffer;
    contentType: string;
    sha256: string;
    metadata?: Record<string, string>;
  }): Promise<{ etag?: string | null; sizeBytes: number }> {
    const spec = SUPABASE_STORAGE_BUCKETS[params.bucketId];
    const encoded = this.encodeObjectPath(params.objectPath);
    const cacheControl = spec.publicRead
      ? "public, max-age=31536000, immutable"
      : "private, no-store";

    const res = await fetch(
      `${this.basePublicUrl}/storage/v1/object/${params.bucketId}/${encoded}`,
      {
        method: "POST",
        headers: this.authHeaders({
          "Content-Type": params.contentType,
          "x-upsert": "true",
          "cache-control": cacheControl,
          "x-amz-meta-sha256": params.sha256,
        }),
        body: new Uint8Array(params.buffer),
      }
    );

    if (!res.ok) {
      throw new Error(
        `Falha no upload para Supabase Storage (${params.bucketId}/${params.objectPath}) [${res.status}]: ${await res.text()}`
      );
    }

    return {
      etag: res.headers.get("etag"),
      sizeBytes: params.buffer.length,
    };
  }

  public async readObjectBytes(
    bucketId: StorageBucketId,
    objectPath: string
  ): Promise<Buffer> {
    const encoded = this.encodeObjectPath(objectPath);
    const res = await fetch(
      `${this.basePublicUrl}/storage/v1/object/authenticated/${bucketId}/${encoded}`,
      {
        method: "GET",
        headers: this.authHeaders(),
      }
    );
    if (!res.ok) {
      throw new Error(
        `Falha ao ler objeto pós-upload (${bucketId}/${objectPath}) [${res.status}]: ${await res.text()}`
      );
    }
    const arrayBuf = await res.arrayBuffer();
    return Buffer.from(arrayBuf);
  }

  public buildPublicUrl(bucketId: StorageBucketId, objectPath: string): string | null {
    const spec = SUPABASE_STORAGE_BUCKETS[bucketId];
    if (!spec.publicRead) return null;
    return `${this.basePublicUrl}/storage/v1/object/public/${bucketId}/${this.encodeObjectPath(objectPath)}`;
  }
}
