import crypto from "node:crypto";
import fs from "node:fs";
import {
  SUPABASE_STORAGE_BUCKETS,
  type StorageBucketId,
} from "../../apps/api/src/db/rlsCatalog.js";
import {
  assertPurposeMimeAndPathCompatibility,
  inspectBinaryMagicBytes,
  sanitizeStorageRelativePath,
  validateUploadPayload,
} from "../../apps/api/src/services/supabaseStorageService.js";
import { safeResolveInside, sha256Buffer } from "../backup/serializer.js";
import type {
  BackupStorageMetadataRecord,
  InspectedStorageObject,
  ParsedStorageReference,
  StorageAssetCategory,
  StorageClassificationResult,
  StorageDbContextHints,
} from "./types.js";

export const OFFICIAL_FIREBASE_STORAGE_BUCKET = "madrinha-personalizados.firebasestorage.app";

const KNOWN_FIREBASE_BUCKETS = new Set([
  OFFICIAL_FIREBASE_STORAGE_BUCKET,
  "madrinha-personalizados.appspot.com",
]);

const KNOWN_SUPABASE_BUCKETS = new Set<string>(Object.keys(SUPABASE_STORAGE_BUCKETS));

const LEGACY_BRAND_MAP: Record<string, string> = {
  guennita: "guennita",
  mimada: "mimada",
  pallyra: "pallyra",
  madrinha: "madrinha",
  tuttymimo: "tuttymimo",
  lapallyra: "lapallyra",
};

/**
 * Extrai o caminho canônico do Firebase Storage (ou referência Supabase já migrada)
 * a partir de qualquer formato de URL ou caminho histórico usado na LA PALLYRA.
 */
export function parseFirebaseStorageUrl(rawValue: string | null | undefined): ParsedStorageReference {
  const raw = String(rawValue || "").trim();
  if (!raw) {
    return { raw: "", kind: "empty", bucketName: null, objectPath: null };
  }

  // Já está no formato canônico privado supabase://<bucketId>/<objectPath>
  if (raw.startsWith("supabase://")) {
    const rest = raw.slice("supabase://".length);
    const slashIdx = rest.indexOf("/");
    if (slashIdx > 0) {
      const bucketId = rest.slice(0, slashIdx);
      const objectPath = rest.slice(slashIdx + 1).replace(/^\/+/, "");
      if (KNOWN_SUPABASE_BUCKETS.has(bucketId) && objectPath) {
        return {
          raw,
          kind: "supabase_canonical",
          bucketName: bucketId,
          objectPath,
          supabaseBucketId: bucketId as StorageBucketId,
        };
      }
    }
  }

  // URI gs://<bucket>/<objectPath>
  if (raw.startsWith("gs://")) {
    const rest = raw.slice("gs://".length);
    const slashIdx = rest.indexOf("/");
    if (slashIdx > 0) {
      const bucketName = rest.slice(0, slashIdx);
      const objectPath = normalizeRawFirebasePath(rest.slice(slashIdx + 1));
      return { raw, kind: "gs_uri", bucketName, objectPath };
    }
  }

  // URL HTTP(S)
  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      const host = parsed.hostname.toLowerCase();

      // 1. Firebase Storage REST Download URL:
      // https://firebasestorage.googleapis.com/v0/b/<bucket>/o/<encodedPath>?alt=media&token=...
      if (host === "firebasestorage.googleapis.com") {
        const match = parsed.pathname.match(/^\/v0\/b\/([^/]+)\/o\/(.+)$/);
        if (match) {
          const bucketName = decodeURIComponent(match[1]);
          const objectPath = normalizeRawFirebasePath(decodeURIComponent(match[2]));
          return { raw, kind: "firebase_download_url", bucketName, objectPath };
        }
      }

      // 2. Google Cloud Storage public URL:
      // https://storage.googleapis.com/<bucket>/<path>
      // https://<bucket>.storage.googleapis.com/<path>
      if (host === "storage.googleapis.com") {
        const parts = parsed.pathname.replace(/^\/+/, "").split("/");
        if (parts.length >= 2) {
          const bucketName = decodeURIComponent(parts[0]);
          const objectPath = normalizeRawFirebasePath(
            parts
              .slice(1)
              .map((seg) => decodeURIComponent(seg))
              .join("/")
          );
          if (KNOWN_FIREBASE_BUCKETS.has(bucketName) || bucketName.includes("madrinha")) {
            return { raw, kind: "gcs_public_url", bucketName, objectPath };
          }
        }
      } else if (host.endsWith(".storage.googleapis.com")) {
        const bucketName = host.slice(0, -".storage.googleapis.com".length);
        const objectPath = normalizeRawFirebasePath(decodeURIComponent(parsed.pathname));
        if (KNOWN_FIREBASE_BUCKETS.has(bucketName) || bucketName.includes("madrinha")) {
          return { raw, kind: "gcs_public_url", bucketName, objectPath };
        }
      }

      // 3. URL pública já migrada do Supabase Storage:
      // https://<ref>.supabase.co/storage/v1/object/public/<bucketId>/<objectPath>
      const supaMatch = parsed.pathname.match(
        /^\/storage\/v1\/object\/(?:public|authenticated)\/([^/]+)\/(.+)$/
      );
      if (supaMatch && KNOWN_SUPABASE_BUCKETS.has(supaMatch[1])) {
        return {
          raw,
          kind: "supabase_public_url",
          bucketName: supaMatch[1],
          objectPath: decodeURIComponent(supaMatch[2]).replace(/^\/+/, ""),
          supabaseBucketId: supaMatch[1] as StorageBucketId,
        };
      }

      return { raw, kind: "external_url", bucketName: null, objectPath: null };
    } catch {
      return { raw, kind: "external_url", bucketName: null, objectPath: null };
    }
  }

  // Ignora data URIs ou caminhos relativos de rota web (/produto/..., /assets/...)
  if (raw.startsWith("data:") || raw.startsWith("blob:")) {
    return { raw, kind: "external_url", bucketName: null, objectPath: null };
  }

  const cleaned = normalizeRawFirebasePath(raw);
  if (!cleaned) {
    return { raw, kind: "empty", bucketName: null, objectPath: null };
  }

  return {
    raw,
    kind: "raw_path",
    bucketName: OFFICIAL_FIREBASE_STORAGE_BUCKET,
    objectPath: cleaned,
  };
}

export function normalizeRawFirebasePath(input: string): string {
  return String(input || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/+/g, "/")
    .trim();
}

export function buildLegacyFirebaseUrls(
  firebasePath: string,
  bucketName: string = OFFICIAL_FIREBASE_STORAGE_BUCKET
): string[] {
  const clean = normalizeRawFirebasePath(firebasePath);
  const encodedPath = encodeURIComponent(clean);
  const encodedSegments = clean
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");

  return [
    `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/${encodedPath}?alt=media`,
    `https://storage.googleapis.com/${bucketName}/${encodedSegments}`,
    `gs://${bucketName}/${clean}`,
  ];
}

function shortStableHash(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex").slice(0, 8);
}

/**
 * Sanitiza cada segmento de caminho para cumprir exatamente o padrão seguro
 * `/^[a-zA-Z0-9._-]+$/` exigido pela Etapa 05B/05C, preservando legibilidade
 * e evitando colisões por meio de hash curto determinístico quando alterado.
 */
export function sanitizePathSegments(
  rawSegments: string[],
  expectedExt: InspectedStorageObject["ext"],
  originalFirebasePath: string
): { segments: string[]; changed: boolean } {
  let changed = false;
  const sanitized: string[] = [];

  for (let i = 0; i < rawSegments.length; i++) {
    const rawSeg = rawSegments[i];
    const isLast = i === rawSegments.length - 1;
    let seg = rawSeg
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, "-")
      .replace(/[^a-zA-Z0-9._-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^\.+/, "")
      .replace(/^[-_]+|[-_]+$/g, "");

    if (!seg || seg === "." || seg === "..") {
      seg = isLast ? `file-${shortStableHash(originalFirebasePath)}` : "dir";
      changed = true;
    }

    if (seg !== rawSeg) {
      changed = true;
    }

    if (isLast) {
      const lower = seg.toLowerCase();
      const validExtSuffixes =
        expectedExt === "jpg"
          ? [".jpg", ".jpeg"]
          : [`.${expectedExt}`];

      const hasMatchingExt = validExtSuffixes.some((ext) => lower.endsWith(ext));
      if (!hasMatchingExt) {
        // Ex.: arquivo histórico sem extensão como pix/1779211108135 -> 1779211108135.png
        seg = `${seg}.${expectedExt}`;
        changed = true;
      } else if (changed) {
        // Se o nome foi alterado na sanitização, anexa hash curto antes da extensão para evitar colisão
        const dotIdx = seg.lastIndexOf(".");
        const base = dotIdx > 0 ? seg.slice(0, dotIdx) : seg;
        const ext = dotIdx > 0 ? seg.slice(dotIdx) : `.${expectedExt}`;
        seg = `${base}-${shortStableHash(originalFirebasePath).slice(0, 6)}${ext}`;
      }
    }

    sanitized.push(seg);
  }

  return { segments: sanitized, changed };
}

/**
 * Classifica um objeto do Firebase Storage para um dos 4 buckets oficiais do Supabase
 * e constrói um caminho canônico que respeita 100% as regras de prefixo, MIME e privacidade.
 */
export function classifyFirebaseStorageObject(params: {
  firebasePath: string;
  inspected: InspectedStorageObject;
  customMetadata?: Record<string, string> | null;
  dbHints?: StorageDbContextHints;
}): StorageClassificationResult {
  const normalized = normalizeRawFirebasePath(params.firebasePath);
  const rawSegments = normalized.split("/").filter(Boolean);
  const firstRaw = (rawSegments[0] || "").toLowerCase();
  const secondRaw = (rawSegments[1] || "").toLowerCase();
  const fileNameRaw = (rawSegments[rawSegments.length - 1] || "").toLowerCase();
  const restAfterFirst = rawSegments.slice(1);
  const notes: string[] = [];

  const isPdf = params.inspected.mime === "application/pdf";
  const meta = params.customMetadata || {};
  const metaVisibility = String(meta.visibility || meta.privacy || "").toLowerCase();
  const isExplicitlyPrivate =
    metaVisibility === "private" ||
    meta.private === "true" ||
    fileNameRaw.startsWith("pf_");

  const ownerUidHint = params.dbHints?.ownerUidByFirebasePath.get(normalized) ?? meta.ownerUid ?? null;
  const orderIdHint = params.dbHints?.orderIdByFirebasePath.get(normalized) ?? meta.orderId ?? null;

  let bucketId: StorageBucketId;
  let prefixSegments: string[];
  let tailSegments: string[];
  let category: StorageAssetCategory;
  let legacyBrand: string | null = null;
  let fallbackUsed = false;

  // 1. Catálogo de produtos e marcas históricas (produtos/guennita, produtos/mimada, produtos/pallyra)
  if (firstRaw === "products" && !isExplicitlyPrivate) {
    if (isPdf) {
      bucketId = "public-media";
      prefixSegments = ["institutional", "products"];
      tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
      category = "institutional_document";
      notes.push("PDF em products/ redirecionado para public-media/institutional/ conforme política de MIME.");
    } else {
      bucketId = "public-catalog";
      prefixSegments = ["products"];
      tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
      category = "product_catalog";
    }
  } else if (firstRaw === "produtos" && !isExplicitlyPrivate) {
    const matchedBrand = LEGACY_BRAND_MAP[secondRaw] ?? null;
    legacyBrand = matchedBrand ?? (secondRaw || "legacy");
    const afterBrand = matchedBrand ? rawSegments.slice(2) : restAfterFirst;
    if (isPdf) {
      bucketId = "public-media";
      prefixSegments = ["institutional", "legacy", legacyBrand];
      tailSegments = afterBrand.length ? afterBrand : rawSegments.slice(-1);
      category = "institutional_document";
    } else {
      bucketId = "public-catalog";
      prefixSegments = ["products", "legacy", legacyBrand];
      tailSegments = afterBrand.length ? afterBrand : rawSegments.slice(-1);
      category = "legacy_brand_catalog";
      notes.push(`Acervo histórico da marca '${legacyBrand}' preservado em public-catalog/products/legacy/${legacyBrand}/.`);
    }
  } else if ((firstRaw === "variations" || firstRaw === "variacoes") && !isExplicitlyPrivate && !isPdf) {
    bucketId = "public-catalog";
    prefixSegments = ["variations"];
    tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
    category = "variation_image";
  } else if (firstRaw === "kits" && !isExplicitlyPrivate && !isPdf) {
    bucketId = "public-catalog";
    prefixSegments = ["kits"];
    tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
    category = "kit_image";
  } else if ((firstRaw === "addons" || firstRaw === "adicionais") && !isExplicitlyPrivate && !isPdf) {
    bucketId = "public-catalog";
    prefixSegments = ["addons"];
    tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
    category = "addon_image";
  } else if ((firstRaw === "collections" || firstRaw === "colecoes") && !isExplicitlyPrivate && !isPdf) {
    bucketId = "public-catalog";
    prefixSegments = ["collections"];
    tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
    category = "collection_image";
  }
  // 2. Mídia pública institucional, campanhas, banners, sobre nós, central de mídia e catálogos PDF
  else if (firstRaw === "banners" && !isExplicitlyPrivate && !isPdf) {
    bucketId = "public-media";
    prefixSegments = ["banners"];
    tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
    category = "banner_media";
  } else if (
    (firstRaw === "campaigns" ||
      firstRaw === "promotional_campaigns" ||
      firstRaw === "campanhas") &&
    !isExplicitlyPrivate &&
    !isPdf
  ) {
    bucketId = "public-media";
    prefixSegments = ["campaigns"];
    tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
    category = "campaign_media";
  } else if (
    (firstRaw === "datas_comemorativas" || firstRaw === "commemorative") &&
    !isExplicitlyPrivate &&
    !isPdf
  ) {
    bucketId = "public-media";
    prefixSegments = ["commemorative"];
    tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
    category = "commemorative_media";
  } else if ((firstRaw === "sobrenos" || firstRaw === "branding") && !isExplicitlyPrivate && !isPdf) {
    bucketId = "public-media";
    prefixSegments = ["branding"];
    tailSegments = firstRaw === "sobrenos" ? ["sobrenos", ...restAfterFirst] : restAfterFirst;
    category = "branding_media";
  } else if (
    (firstRaw === "institutional" || firstRaw === "catalogos" || firstRaw === "institucional") &&
    !isExplicitlyPrivate
  ) {
    bucketId = "public-media";
    prefixSegments = ["institutional"];
    tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
    category = "institutional_document";
  } else if (
    (firstRaw === "media_center" ||
      firstRaw === "media-center" ||
      firstRaw === "central_midia" ||
      firstRaw === "media" ||
      firstRaw === "gift_lists" ||
      firstRaw === "giftlists" ||
      firstRaw === "avatars") &&
    !isExplicitlyPrivate
  ) {
    if (isPdf) {
      bucketId = "public-media";
      prefixSegments = ["institutional", "media-center"];
      tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
      category = "institutional_document";
    } else {
      bucketId = "public-media";
      prefixSegments = ["media-center"];
      tailSegments =
        firstRaw === "media_center" || firstRaw === "media-center"
          ? restAfterFirst
          : rawSegments;
      category = "media_center";
    }
  } else if ((firstRaw === "reviews" || firstRaw === "avaliacoes" || firstRaw === "feedbacks") && !isExplicitlyPrivate && !isPdf) {
    bucketId = "public-media";
    prefixSegments = ["reviews"];
    tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
    category = "review_media";
  }
  // 3. Personalizações privadas de clientes, artes de aprovação e sessões
  else if (firstRaw === "sales_personalization" || fileNameRaw.startsWith("pf_")) {
    if (isPdf) {
      bucketId = "private-documents";
      prefixSegments = ["orders", "legacy-personalization"];
      tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
      category = "order_document";
      notes.push("PDF encontrado em área de personalização movido para private-documents/orders/.");
    } else {
      bucketId = "private-personalization";
      if (orderIdHint) {
        prefixSegments = ["orders", orderIdHint];
      } else if (ownerUidHint) {
        prefixSegments = ["customers", ownerUidHint];
      } else {
        prefixSegments = ["orders", "legacy-personalization"];
      }
      tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
      category = "personalization_artwork";
    }
  } else if (firstRaw === "art-approvals" || firstRaw === "art_approvals" || firstRaw === "aprovacao") {
    if (isPdf) {
      bucketId = "private-documents";
      prefixSegments = ["orders", "art-approvals"];
      tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
      category = "order_document";
    } else {
      bucketId = "private-personalization";
      prefixSegments = ["art-approvals"];
      tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
      category = "art_approval";
    }
  } else if (firstRaw === "sessions") {
    if (isPdf) {
      bucketId = "private-documents";
      prefixSegments = ["orders", "sessions"];
      tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
      category = "order_document";
    } else {
      bucketId = "private-personalization";
      prefixSegments = ["sessions"];
      tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
      category = "session_upload";
    }
  } else if (firstRaw === "customers" || firstRaw === "clientes" || firstRaw === "personalizations") {
    if (isPdf) {
      bucketId = "private-documents";
      prefixSegments = ["b2b", "customers"];
      tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
      category = "b2b_document";
    } else {
      bucketId = "private-personalization";
      prefixSegments = ["customers"];
      tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
      category = "customer_personalization";
    }
  }
  // 4. Documentos privados: pedidos, orçamentos, comprovantes, fiscal, PIX, B2B e backups
  else if (firstRaw === "orders") {
    if (isPdf) {
      bucketId = "private-documents";
      prefixSegments = ["orders"];
      tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
      category = "order_document";
    } else {
      bucketId = "private-personalization";
      prefixSegments = ["orders"];
      tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
      category = "personalization_artwork";
    }
  } else if (firstRaw === "order_pdfs" || firstRaw === "orcamentos" || firstRaw === "pedidos_pdf") {
    bucketId = "private-documents";
    prefixSegments = ["orders", firstRaw];
    tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
    category = "order_document";
  } else if (firstRaw === "receipts" || firstRaw === "comprovantes" || firstRaw === "pagamentos") {
    bucketId = "private-documents";
    prefixSegments = ["receipts"];
    tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
    category = "payment_receipt";
  } else if (firstRaw === "fiscal" || firstRaw === "notas" || firstRaw === "nfe") {
    bucketId = "private-documents";
    prefixSegments = ["fiscal"];
    tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
    category = "fiscal_document";
  } else if (firstRaw === "pix") {
    bucketId = "private-documents";
    prefixSegments = ["pix"];
    tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
    category = "pix_document";
  } else if (
    firstRaw === "b2b" ||
    firstRaw === "documents" ||
    firstRaw === "documentos" ||
    firstRaw === "private" ||
    firstRaw === "corporativo"
  ) {
    bucketId = "private-documents";
    prefixSegments = ["b2b"];
    tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
    category = "b2b_document";
  } else if (firstRaw === "backups") {
    bucketId = "private-documents";
    prefixSegments = ["backups"];
    tailSegments = restAfterFirst.length ? restAfterFirst : rawSegments;
    category = "private_backup";
  }
  // 5. Fallback conservador (fail-closed para arquivos privados/PDFs/desconhecidos)
  else {
    fallbackUsed = true;
    if (isExplicitlyPrivate || isPdf || Boolean(ownerUidHint) || Boolean(orderIdHint)) {
      bucketId = "private-documents";
      prefixSegments = ["b2b", "legacy-unclassified"];
      tailSegments = rawSegments;
      category = "b2b_document";
      notes.push("Prefixo desconhecido classificado em modo fail-closed para private-documents/b2b/legacy-unclassified/.");
    } else {
      bucketId = "public-media";
      prefixSegments = ["media-center", "legacy"];
      tailSegments = rawSegments;
      category = "media_center";
      notes.push("Prefixo de imagem desconhecido classificado em public-media/media-center/legacy/ para conferência.");
    }
  }

  const combinedRawSegments = [...prefixSegments, ...(tailSegments.length > 0 ? tailSegments : [rawSegments[rawSegments.length - 1] || "asset"])];
  const { segments: safeSegments, changed: sanitizedChanged } = sanitizePathSegments(
    combinedRawSegments,
    params.inspected.ext,
    normalized
  );

  // Garante compatibilidade com sanitizeStorageRelativePath e assertPurposeMimeAndPathCompatibility (Etapa 05B/05C)
  const rawCandidatePath = safeSegments.join("/");
  const sanitizedObjectPath = sanitizeStorageRelativePath(bucketId, rawCandidatePath);
  assertPurposeMimeAndPathCompatibility({
    bucketId,
    normalizedPath: sanitizedObjectPath,
    mime: params.inspected.mime,
  });

  const spec = SUPABASE_STORAGE_BUCKETS[bucketId];
  return {
    firebasePath: normalized,
    bucketId,
    objectPath: sanitizedObjectPath,
    isPrivate: !spec.publicRead,
    category,
    legacyBrand,
    sanitizedChanged,
    fallbackUsed,
    notes,
  };
}

export interface BinaryValidationOutcome {
  ok: true;
  buffer: Buffer;
  inspected: InspectedStorageObject;
  classification: StorageClassificationResult;
  warnings: string[];
}

export interface BinaryValidationFailure {
  ok: false;
  category:
    | "missing_source_file"
    | "checksum_mismatch"
    | "size_mismatch"
    | "invalid_magic_bytes"
    | "disallowed_mime"
    | "file_too_large"
    | "path_validation_error";
  reason: string;
}

/**
 * Lê os bytes originais do backup (sem qualquer transformação), valida tamanho,
 * checksum SHA-256 contra o manifesto do backup, magic bytes reais, transparência
 * PNG/WebP, dimensões, classificação de bucket e limites de segurança da Etapa 05B/05C.
 */
export function inspectAndClassifyBackupObject(params: {
  backupDir: string;
  record: BackupStorageMetadataRecord;
  dbHints?: StorageDbContextHints;
}): BinaryValidationOutcome | BinaryValidationFailure {
  const { backupDir, record, dbHints } = params;
  const warnings: string[] = [];

  let absPath: string;
  try {
    absPath = safeResolveInside(backupDir, record.localRelativePath);
  } catch (err) {
    return {
      ok: false,
      category: "path_validation_error",
      reason: err instanceof Error ? err.message : "Caminho local inválido no backup.",
    };
  }

  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    return {
      ok: false,
      category: "missing_source_file",
      reason: `Arquivo binário ausente no diretório de backup: ${record.localRelativePath}`,
    };
  }

  const buffer = fs.readFileSync(absPath);
  const actualSha256 = sha256Buffer(buffer);
  const actualSizeBytes = buffer.length;

  if (record.sha256 && record.sha256 !== actualSha256) {
    return {
      ok: false,
      category: "checksum_mismatch",
      reason: `SHA-256 divergente para '${record.name}': esperado ${record.sha256}, obtido ${actualSha256}.`,
    };
  }

  if (typeof record.sizeBytes === "number" && record.sizeBytes > 0 && record.sizeBytes !== actualSizeBytes) {
    return {
      ok: false,
      category: "size_mismatch",
      reason: `Tamanho em bytes divergente para '${record.name}': esperado ${record.sizeBytes}, obtido ${actualSizeBytes}.`,
    };
  }

  const magic = inspectBinaryMagicBytes(buffer);
  if (!magic) {
    const headText = buffer.subarray(0, 256).toString("utf8").trimStart().toLowerCase();
    const isDisguisedMarkup =
      headText.startsWith("<svg") ||
      headText.startsWith("<?xml") ||
      headText.startsWith("<!doctype html") ||
      headText.startsWith("<html") ||
      headText.includes("<script");
    return {
      ok: false,
      category: isDisguisedMarkup ? "disallowed_mime" : "invalid_magic_bytes",
      reason: isDisguisedMarkup
        ? "Payload ativo/SVG/HTML disfarçado bloqueado pela política de segurança."
        : "Assinatura binária (magic bytes) inválida ou formato não suportado.",
    };
  }

  const dimensions =
    magic.width !== null && magic.height !== null ? `${magic.width}x${magic.height}` : null;

  const inspected: InspectedStorageObject = {
    mime: magic.mime,
    ext: magic.ext,
    sizeBytes: actualSizeBytes,
    sha256: actualSha256,
    width: magic.width,
    height: magic.height,
    dimensions,
    hasAlpha: magic.hasAlpha,
    preservesAlpha: magic.preservesAlpha,
  };

  if (record.contentType) {
    const declaredBase = record.contentType.split(";")[0].trim().toLowerCase();
    const normalizedDeclared = declaredBase === "image/jpg" ? "image/jpeg" : declaredBase;
    if (normalizedDeclared && normalizedDeclared !== inspected.mime) {
      warnings.push(
        `MIME declarado no legado (${record.contentType}) difere do binário real (${inspected.mime}); mantido MIME real inspecionado.`
      );
    }
  }

  let classification: StorageClassificationResult;
  try {
    classification = classifyFirebaseStorageObject({
      firebasePath: record.name,
      inspected,
      customMetadata: record.customMetadata,
      dbHints,
    });
  } catch (err) {
    return {
      ok: false,
      category: "path_validation_error",
      reason: err instanceof Error ? err.message : "Falha na classificação/validação de caminho.",
    };
  }

  try {
    validateUploadPayload({
      bucketId: classification.bucketId,
      objectPath: classification.objectPath,
      declaredMime: inspected.mime,
      buffer,
      isDirectSigned: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Payload rejeitado pelas regras do bucket.";
    const isTooLarge = msg.toLowerCase().includes("excede") || msg.toLowerCase().includes("tamanho");
    const isMime = msg.toLowerCase().includes("mime") || msg.toLowerCase().includes("permitido");
    return {
      ok: false,
      category: isTooLarge ? "file_too_large" : isMime ? "disallowed_mime" : "path_validation_error",
      reason: msg,
    };
  }

  if (classification.fallbackUsed) {
    warnings.push(...classification.notes);
  }

  return {
    ok: true,
    buffer,
    inspected,
    classification,
    warnings,
  };
}
