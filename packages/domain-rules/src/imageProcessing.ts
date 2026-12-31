/**
 * Central image processing, transparency preservation, and upload limit policy
 * shared across SITE (apps/site), ADMIN (apps/admin), and API (apps/api).
 *
 * Pure TypeScript + Web APIs (works identically in Browser and Node.js runtimes).
 */

export type ImageUploadPurpose =
  | "personalization"
  | "thermal_pix_qr"
  | "general_media";

export type SupportedImageMime = "image/png" | "image/jpeg" | "image/webp";
export type SupportedAdminMediaMime = SupportedImageMime | "application/pdf";

export const ALLOWED_IMAGE_MIME_TYPES: readonly SupportedImageMime[] = [
  "image/png",
  "image/jpeg",
  "image/webp",
];

export const ALLOWED_ADMIN_MEDIA_MIME_TYPES: readonly SupportedAdminMediaMime[] = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
];

/**
 * Approved global upload limits (single source of truth across SITE, ADMIN, API, and Storage).
 * - Personalizações: até 5 MB (independente do método de upload)
 * - QR Code PIX térmico: PNG de até 2 MB
 * - Mídias gerais autorizadas: até 20 MB
 */
export const IMAGE_PURPOSE_LIMITS_BYTES: Readonly<Record<ImageUploadPurpose, number>> = {
  personalization: 5 * 1024 * 1024, // 5 MB
  thermal_pix_qr: 2 * 1024 * 1024, // 2 MB (somente PNG)
  general_media: 20 * 1024 * 1024, // 20 MB
};

export interface InspectedImageBinary {
  mime: SupportedImageMime;
  ext: "png" | "jpg" | "webp";
  width: number | null;
  height: number | null;
  hasAlpha: boolean;
  colorType: number | null;
  hasTrnsChunk: boolean;
}

export interface AlphaPixelStats {
  totalPixels: number;
  transparentPixelCount: number; // alpha === 0
  semiTransparentPixelCount: number; // 1 <= alpha <= 254
  opaquePixelCount: number; // alpha === 255
  hasAnyTransparentPixel: boolean;
  hasPartialAlpha: boolean;
  minAlpha: number;
  maxAlpha: number;
}

export interface AlphaComparisonResult {
  preserved: boolean;
  reason?: string;
  transparentRatioBefore: number;
  transparentRatioAfter: number;
  semiTransparentRatioBefore: number;
  semiTransparentRatioAfter: number;
}

export interface ImageProcessingStrategy {
  preserveOriginalFormat: boolean;
  targetMime: SupportedImageMime;
  allowWebpConversion: boolean;
  skipLossyCompression: boolean;
  reason: string;
}

export interface ProcessImageOptions {
  purpose?: ImageUploadPurpose;
  maxSizeBytes?: number;
  maxWidthOrHeight?: number;
  /**
   * Explicitly enables WebP conversion ONLY for compatible opaque assets
   * (never for PNG/WebP with transparency or thermal PIX QR Codes).
   */
  allowWebpConversion?: boolean;
  /**
   * Quality used only for lossy encodings (JPEG / opaque WebP). Range 0.1..1.0.
   */
  quality?: number;
}

export interface ProcessedImageResult {
  file: File;
  originalMime: SupportedImageMime;
  outputMime: SupportedImageMime;
  originalSizeBytes: number;
  outputSizeBytes: number;
  width: number | null;
  height: number | null;
  hasAlpha: boolean;
  alphaPreserved: boolean;
  changed: boolean;
  strategy: ImageProcessingStrategy;
}

const textDecoder = new TextDecoder("ascii");
const utf8Decoder = new TextDecoder("utf-8", { fatal: false });

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] * 0x1000000) +
    ((bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3])
  );
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function hasDisallowedMarkupPrefix(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(512, bytes.length);
  const head = utf8Decoder.decode(bytes.subarray(0, sampleLen)).trimStart().toLowerCase();
  return (
    head.startsWith("<svg") ||
    head.startsWith("<?xml") ||
    head.startsWith("<!doctype") ||
    head.startsWith("<html") ||
    head.startsWith("<script")
  );
}

/**
 * Inspects real magic bytes & container metadata (works in both browser and Node.js).
 * Blocks SVG/HTML/XML/script payloads even if renamed to .png/.jpg/.webp.
 */
export function inspectImageBinary(bytes: Uint8Array): InspectedImageBinary | null {
  if (!bytes || bytes.length < 8) return null;
  if (hasDisallowedMarkupPrefix(bytes)) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    let width: number | null = null;
    let height: number | null = null;
    let colorType: number | null = null;
    let hasAlpha = false;
    let hasTrnsChunk = false;

    if (bytes.length >= 29 && textDecoder.decode(bytes.subarray(12, 16)) === "IHDR") {
      width = readUint32BE(bytes, 16);
      height = readUint32BE(bytes, 20);
      colorType = bytes[25];
      // 4 = Grayscale + Alpha, 6 = RGBA Truecolor + Alpha
      hasAlpha = colorType === 4 || colorType === 6;

      if (!hasAlpha) {
        let offset = 8;
        while (offset + 12 <= bytes.length) {
          const chunkLen = readUint32BE(bytes, offset);
          const chunkType = textDecoder.decode(bytes.subarray(offset + 4, offset + 8));
          if (chunkType === "tRNS") {
            hasAlpha = true;
            hasTrnsChunk = true;
            break;
          }
          if (chunkType === "IDAT" || chunkType === "IEND") {
            break;
          }
          if (chunkLen > bytes.length || offset + 12 + chunkLen > bytes.length) break;
          offset += 12 + chunkLen;
        }
      }
    }

    return {
      mime: "image/png",
      ext: "png",
      width,
      height,
      hasAlpha,
      colorType,
      hasTrnsChunk,
    };
  }

  // JPEG: FF D8 FF
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    let width: number | null = null;
    let height: number | null = null;
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      if (marker === 0xd9 || marker === 0xda) break;
      const segLen = readUint16BE(bytes, offset + 2);
      if (segLen < 2) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        height = readUint16BE(bytes, offset + 5);
        width = readUint16BE(bytes, offset + 7);
        break;
      }
      offset += 2 + segLen;
    }

    return {
      mime: "image/jpeg",
      ext: "jpg",
      width,
      height,
      hasAlpha: false,
      colorType: null,
      hasTrnsChunk: false,
    };
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    textDecoder.decode(bytes.subarray(0, 4)) === "RIFF" &&
    textDecoder.decode(bytes.subarray(8, 12)) === "WEBP"
  ) {
    let width: number | null = null;
    let height: number | null = null;
    let hasAlpha = false;

    if (bytes.length >= 30 && textDecoder.decode(bytes.subarray(12, 16)) === "VP8X") {
      const flags = bytes[20];
      hasAlpha = (flags & 0x10) !== 0;
      width = 1 + readUint24LE(bytes, 24);
      height = 1 + readUint24LE(bytes, 27);
    } else if (bytes.length >= 25 && textDecoder.decode(bytes.subarray(12, 16)) === "VP8L") {
      const b0 = bytes[21];
      const b1 = bytes[22];
      const b2 = bytes[23];
      const b3 = bytes[24];
      width = 1 + (((b1 & 0x3f) << 8) | b0);
      height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
      hasAlpha = (b3 & 0x10) !== 0;
    } else if (bytes.length >= 30 && textDecoder.decode(bytes.subarray(12, 16)) === "VP8 ") {
      // Lossy VP8 bitstream header (no alpha)
      if (bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
        width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
        height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
      }
    }

    // Fallback scan for ALPH chunk inside RIFF container (e.g., mixed VP8 + ALPH)
    if (!hasAlpha) {
      let offset = 12;
      while (offset + 8 <= bytes.length) {
        const chunkType = textDecoder.decode(bytes.subarray(offset, offset + 4));
        const chunkSize =
          bytes[offset + 4] |
          (bytes[offset + 5] << 8) |
          (bytes[offset + 6] << 16) |
          (bytes[offset + 7] * 0x1000000);
        if (chunkType === "ALPH") {
          hasAlpha = true;
          break;
        }
        if (chunkSize < 0 || offset + 8 + chunkSize > bytes.length) break;
        offset += 8 + chunkSize + (chunkSize % 2);
      }
    }

    return {
      mime: "image/webp",
      ext: "webp",
      width,
      height,
      hasAlpha,
      colorType: null,
      hasTrnsChunk: false,
    };
  }

  return null;
}

export function normalizeMimeType(mime?: string | null): string {
  const clean = String(mime || "").split(";")[0].trim().toLowerCase();
  if (clean === "image/jpg") return "image/jpeg";
  return clean;
}

export function formatByteLimitLabel(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return Number.isInteger(mb) ? `${mb} MB` : `${mb.toFixed(1)} MB`;
}

export function validateImageFileLimits(
  fileSizeBytes: number,
  mimeType: string,
  purpose: ImageUploadPurpose = "general_media"
): { ok: true; maxBytes: number } | { ok: false; error: string; statusCode: 400 | 413 } {
  const normalizedMime = normalizeMimeType(mimeType);
  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
    return {
      ok: false,
      statusCode: 400,
      error: "O arquivo selecionado está vazio ou inválido.",
    };
  }

  if (purpose === "thermal_pix_qr") {
    if (normalizedMime !== "image/png") {
      return {
        ok: false,
        statusCode: 400,
        error: "O QR Code PIX térmico deve ser estritamente uma imagem PNG.",
      };
    }
  } else if (!ALLOWED_IMAGE_MIME_TYPES.includes(normalizedMime as SupportedImageMime)) {
    return {
      ok: false,
      statusCode: 400,
      error: "Formato não suportado. Use PNG, JPG ou WEBP.",
    };
  }

  const maxBytes = IMAGE_PURPOSE_LIMITS_BYTES[purpose];
  if (fileSizeBytes > maxBytes) {
    return {
      ok: false,
      statusCode: 413,
      error: `O arquivo excede o limite máximo permitido de ${formatByteLimitLabel(maxBytes)}.`,
    };
  }

  return { ok: true, maxBytes };
}

/**
 * Counts transparent and semi-transparent pixels in an RGBA buffer.
 */
export function analyzeRgbaAlpha(rgba: Uint8ClampedArray | Uint8Array): AlphaPixelStats {
  const totalPixels = Math.floor(rgba.length / 4);
  let transparentPixelCount = 0;
  let semiTransparentPixelCount = 0;
  let opaquePixelCount = 0;
  let minAlpha = totalPixels > 0 ? 255 : 0;
  let maxAlpha = 0;

  for (let i = 3; i < rgba.length; i += 4) {
    const a = rgba[i];
    if (a < minAlpha) minAlpha = a;
    if (a > maxAlpha) maxAlpha = a;
    if (a === 0) {
      transparentPixelCount += 1;
    } else if (a < 255) {
      semiTransparentPixelCount += 1;
    } else {
      opaquePixelCount += 1;
    }
  }

  return {
    totalPixels,
    transparentPixelCount,
    semiTransparentPixelCount,
    opaquePixelCount,
    hasAnyTransparentPixel: transparentPixelCount > 0 || semiTransparentPixelCount > 0,
    hasPartialAlpha: semiTransparentPixelCount > 0,
    minAlpha,
    maxAlpha,
  };
}

/**
 * Verifies that transparency (both fully transparent background pixels and
 * semi-transparent anti-aliased edges) was preserved after processing/conversion.
 */
export function compareRgbaAlphaPreservation(
  before: AlphaPixelStats,
  after: AlphaPixelStats
): AlphaComparisonResult {
  const transparentRatioBefore =
    before.totalPixels > 0 ? before.transparentPixelCount / before.totalPixels : 0;
  const transparentRatioAfter =
    after.totalPixels > 0 ? after.transparentPixelCount / after.totalPixels : 0;
  const semiTransparentRatioBefore =
    before.totalPixels > 0 ? before.semiTransparentPixelCount / before.totalPixels : 0;
  const semiTransparentRatioAfter =
    after.totalPixels > 0 ? after.semiTransparentPixelCount / after.totalPixels : 0;

  if (!before.hasAnyTransparentPixel) {
    return {
      preserved: true,
      transparentRatioBefore,
      transparentRatioAfter,
      semiTransparentRatioBefore,
      semiTransparentRatioAfter,
    };
  }

  if (!after.hasAnyTransparentPixel) {
    return {
      preserved: false,
      reason: "O canal alfa foi totalmente achatado após o processamento.",
      transparentRatioBefore,
      transparentRatioAfter,
      semiTransparentRatioBefore,
      semiTransparentRatioAfter,
    };
  }

  // Detect substantial loss of transparent background area (e.g. > 20% relative drop)
  if (transparentRatioBefore > 0.01 && transparentRatioAfter < transparentRatioBefore * 0.8) {
    return {
      preserved: false,
      reason: "Perda significativa de pixels transparentes detectada após o processamento.",
      transparentRatioBefore,
      transparentRatioAfter,
      semiTransparentRatioBefore,
      semiTransparentRatioAfter,
    };
  }

  // Detect complete elimination of semi-transparent edges on anti-aliased artwork
  if (before.hasPartialAlpha && before.semiTransparentPixelCount >= 8 && after.semiTransparentPixelCount === 0) {
    return {
      preserved: false,
      reason: "Bordas semitransparentes foram perdidas após o processamento.",
      transparentRatioBefore,
      transparentRatioAfter,
      semiTransparentRatioBefore,
      semiTransparentRatioAfter,
    };
  }

  return {
    preserved: true,
    transparentRatioBefore,
    transparentRatioAfter,
    semiTransparentRatioBefore,
    semiTransparentRatioAfter,
  };
}

/**
 * Single decision engine controlling format preservation and WebP eligibility.
 * - thermal_pix_qr: ALWAYS PNG original (never lossy, never WebP).
 * - PNG with alpha (header or pixel-verified): ALWAYS preserve PNG (never convert to WebP).
 * - WebP with alpha: ALWAYS preserve WebP (never flatten or drop alpha).
 * - Opaque PNG/JPEG/WebP: WebP conversion allowed ONLY when caller explicitly sets allowWebpConversion.
 */
export function decideImageProcessingStrategy(params: {
  mime: SupportedImageMime;
  hasAlpha: boolean;
  purpose: ImageUploadPurpose;
  allowWebpConversion?: boolean;
}): ImageProcessingStrategy {
  if (params.purpose === "thermal_pix_qr") {
    return {
      preserveOriginalFormat: true,
      targetMime: "image/png",
      allowWebpConversion: false,
      skipLossyCompression: true,
      reason: "QR Code PIX térmico exige PNG original sem perda ou conversão.",
    };
  }

  if (params.mime === "image/png" && params.hasAlpha) {
    return {
      preserveOriginalFormat: true,
      targetMime: "image/png",
      allowWebpConversion: false,
      skipLossyCompression: true,
      reason: "PNG com transparência: formato original e canal alfa preservados integralmente.",
    };
  }

  if (params.mime === "image/webp" && params.hasAlpha) {
    return {
      preserveOriginalFormat: true,
      targetMime: "image/webp",
      allowWebpConversion: false,
      skipLossyCompression: true,
      reason: "WebP com transparência: canal alfa preservado sem achatamento.",
    };
  }

  if (params.allowWebpConversion === true && !params.hasAlpha) {
    return {
      preserveOriginalFormat: false,
      targetMime: "image/webp",
      allowWebpConversion: true,
      skipLossyCompression: false,
      reason: "Imagem opaca em fluxo compatível: conversão para WebP permitida.",
    };
  }

  return {
    preserveOriginalFormat: true,
    targetMime: params.mime,
    allowWebpConversion: false,
    skipLossyCompression: params.mime === "image/png",
    reason: "Formato original preservado por padrão.",
  };
}

function replaceExtensionForMime(fileName: string, mime: SupportedImageMime): string {
  const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
  if (!fileName) return `imagem.${ext}`;
  if (/\.[^/.]+$/.test(fileName)) {
    return fileName.replace(/\.[^/.]+$/, `.${ext}`);
  }
  return `${fileName}.${ext}`;
}

async function decodeImageAndSampleAlpha(blob: Blob): Promise<{
  width: number;
  height: number;
  stats: AlphaPixelStats;
  image: HTMLImageElement;
} | null> {
  if (typeof document === "undefined" || typeof Image === "undefined" || typeof URL === "undefined") {
    return null;
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Falha ao decodificar imagem."));
      el.src = objectUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) return null;

    // Sample up to 512px longest side for fast pixel alpha verification without heavy memory
    const sampleScale = Math.min(1, 512 / Math.max(width, height));
    const sampleW = Math.max(1, Math.round(width * sampleScale));
    const sampleH = Math.max(1, Math.round(height * sampleScale));

    const canvas = document.createElement("canvas");
    canvas.width = sampleW;
    canvas.height = sampleH;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;

    ctx.clearRect(0, 0, sampleW, sampleH);
    ctx.drawImage(img, 0, 0, sampleW, sampleH);
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
    return {
      width,
      height,
      stats: analyzeRgbaAlpha(data),
      image: img,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function renderCanvasPreservingAlpha(
  source: Blob,
  targetMime: SupportedImageMime,
  maxWidthOrHeight: number,
  quality: number
): Promise<{ blob: Blob; width: number; height: number; alphaStats: AlphaPixelStats } | null> {
  if (typeof document === "undefined" || typeof Image === "undefined" || typeof URL === "undefined") {
    return null;
  }

  const objectUrl = URL.createObjectURL(source);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Falha ao carregar imagem para redimensionamento."));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) return null;

    const scale = maxWidthOrHeight > 0 ? Math.min(1, maxWidthOrHeight / Math.max(srcW, srcH)) : 1;
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;

    // Guarantee transparent backing (never fill white for general uploads)
    ctx.clearRect(0, 0, dstW, dstH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, dstW, dstH);

    const blob = await new Promise<Blob | null>((resolve) => {
      if (targetMime === "image/png") {
        canvas.toBlob((b) => resolve(b), "image/png");
      } else {
        canvas.toBlob((b) => resolve(b), targetMime, quality);
      }
    });

    if (!blob) return null;

    // Re-decode output blob to verify real alpha channel survived encoding
    const verified = await decodeImageAndSampleAlpha(blob);
    const alphaStats = verified ? verified.stats : analyzeRgbaAlpha(ctx.getImageData(0, 0, dstW, dstH).data);

    return {
      blob,
      width: dstW,
      height: dstH,
      alphaStats,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Centralized browser-side image processor for SITE and ADMIN uploads.
 * Guarantees transparency, alpha channel, and anti-aliased edges for PNG and WebP.
 * Never silently flattens transparent images or converts transparent PNGs to WebP.
 */
export async function processImageForUpload(
  file: File,
  options: ProcessImageOptions = {}
): Promise<ProcessedImageResult> {
  const purpose: ImageUploadPurpose = options.purpose ?? "general_media";
  const maxBytes = options.maxSizeBytes ?? IMAGE_PURPOSE_LIMITS_BYTES[purpose];
  const maxWidthOrHeight =
    options.maxWidthOrHeight ?? (purpose === "personalization" ? 2000 : 1800);
  const quality = Math.min(0.95, Math.max(0.5, options.quality ?? 0.88));

  const bytes = new Uint8Array(await file.arrayBuffer());
  const inspected = inspectImageBinary(bytes);
  if (!inspected) {
    throw new Error(
      "Conteúdo de imagem inválido ou não suportado. Envie apenas PNG, JPG ou WEBP válidos."
    );
  }

  const limitCheck = validateImageFileLimits(file.size, inspected.mime, purpose);
  if (limitCheck.ok === false) {
    throw new Error(limitCheck.error);
  }

  // Pixel-level alpha inspection when running in a browser DOM
  const beforeDecoded = await decodeImageAndSampleAlpha(file).catch(() => null);
  const hasAlpha =
    inspected.hasAlpha || Boolean(beforeDecoded?.stats.hasAnyTransparentPixel);
  const width = inspected.width ?? beforeDecoded?.width ?? null;
  const height = inspected.height ?? beforeDecoded?.height ?? null;

  const strategy = decideImageProcessingStrategy({
    mime: inspected.mime,
    hasAlpha,
    purpose,
    allowWebpConversion: options.allowWebpConversion,
  });

  // Thermal PIX QR: ALWAYS return untouched original PNG bytes
  if (purpose === "thermal_pix_qr") {
    return {
      file,
      originalMime: inspected.mime,
      outputMime: inspected.mime,
      originalSizeBytes: file.size,
      outputSizeBytes: file.size,
      width,
      height,
      hasAlpha,
      alphaPreserved: true,
      changed: false,
      strategy,
    };
  }

  const needsResize =
    width !== null &&
    height !== null &&
    maxWidthOrHeight > 0 &&
    Math.max(width, height) > maxWidthOrHeight;

  // For PNG/WebP with transparency: preserve original untouched whenever it already fits
  // inside the purpose size limit and max dimensions (0 re-encoding, 100% alpha fidelity).
  if (hasAlpha && !needsResize && file.size <= maxBytes) {
    return {
      file:
        file.type === inspected.mime
          ? file
          : new File([file], replaceExtensionForMime(file.name, inspected.mime), {
              type: inspected.mime,
            }),
      originalMime: inspected.mime,
      outputMime: inspected.mime,
      originalSizeBytes: file.size,
      outputSizeBytes: file.size,
      width,
      height,
      hasAlpha: true,
      alphaPreserved: true,
      changed: false,
      strategy,
    };
  }

  // If opaque and already small enough and no WebP conversion requested, keep untouched
  if (!hasAlpha && !needsResize && !strategy.allowWebpConversion && file.size <= maxBytes) {
    return {
      file:
        file.type === inspected.mime
          ? file
          : new File([file], replaceExtensionForMime(file.name, inspected.mime), {
              type: inspected.mime,
            }),
      originalMime: inspected.mime,
      outputMime: inspected.mime,
      originalSizeBytes: file.size,
      outputSizeBytes: file.size,
      width,
      height,
      hasAlpha: false,
      alphaPreserved: true,
      changed: false,
      strategy,
    };
  }

  // Resize / optimize via alpha-safe Canvas 2D
  const rendered = await renderCanvasPreservingAlpha(
    file,
    strategy.targetMime,
    maxWidthOrHeight,
    quality
  ).catch(() => null);

  if (!rendered) {
    // Safe fallback: preserve original untouched file
    return {
      file,
      originalMime: inspected.mime,
      outputMime: inspected.mime,
      originalSizeBytes: file.size,
      outputSizeBytes: file.size,
      width,
      height,
      hasAlpha,
      alphaPreserved: true,
      changed: false,
      strategy,
    };
  }

  // Validate alpha preservation strictly whenever original image carried transparency
  let alphaPreserved = true;
  if (hasAlpha && beforeDecoded) {
    const cmp = compareRgbaAlphaPreservation(beforeDecoded.stats, rendered.alphaStats);
    alphaPreserved = cmp.preserved;

    if (!cmp.preserved) {
      // Never ship a flattened derivative!
      // If WebP lost alpha, retry in lossless PNG; otherwise keep untouched original.
      if (strategy.targetMime === "image/webp") {
        const pngRetry = await renderCanvasPreservingAlpha(
          file,
          "image/png",
          maxWidthOrHeight,
          1
        ).catch(() => null);
        if (pngRetry && compareRgbaAlphaPreservation(beforeDecoded.stats, pngRetry.alphaStats).preserved) {
          const pngFile = new File(
            [pngRetry.blob],
            replaceExtensionForMime(file.name, "image/png"),
            { type: "image/png" }
          );
          if (pngFile.size <= maxBytes) {
            return {
              file: pngFile,
              originalMime: inspected.mime,
              outputMime: "image/png",
              originalSizeBytes: file.size,
              outputSizeBytes: pngFile.size,
              width: pngRetry.width,
              height: pngRetry.height,
              hasAlpha: true,
              alphaPreserved: true,
              changed: true,
              strategy: {
                ...strategy,
                preserveOriginalFormat: false,
                targetMime: "image/png",
                allowWebpConversion: false,
                skipLossyCompression: true,
                reason: "Fallback automático para PNG sem perda após detectar perda de alfa no WebP.",
              },
            };
          }
        }
      }

      return {
        file,
        originalMime: inspected.mime,
        outputMime: inspected.mime,
        originalSizeBytes: file.size,
        outputSizeBytes: file.size,
        width,
        height,
        hasAlpha: true,
        alphaPreserved: true,
        changed: false,
        strategy: {
          ...strategy,
          preserveOriginalFormat: true,
          targetMime: inspected.mime,
          reason: cmp.reason || "Original preservado para evitar perda de transparência.",
        },
      };
    }
  }

  // Only adopt processed output when it reduces size OR original exceeded dimension/size cap
  const shouldAdopt =
    rendered.blob.size > 0 &&
    rendered.blob.size <= maxBytes &&
    (rendered.blob.size < file.size || needsResize || file.size > maxBytes);

  if (!shouldAdopt) {
    return {
      file,
      originalMime: inspected.mime,
      outputMime: inspected.mime,
      originalSizeBytes: file.size,
      outputSizeBytes: file.size,
      width,
      height,
      hasAlpha,
      alphaPreserved: true,
      changed: false,
      strategy,
    };
  }

  const outMime = strategy.targetMime;
  const outputFile = new File(
    [rendered.blob],
    replaceExtensionForMime(file.name, outMime),
    { type: outMime }
  );

  return {
    file: outputFile,
    originalMime: inspected.mime,
    outputMime: outMime,
    originalSizeBytes: file.size,
    outputSizeBytes: outputFile.size,
    width: rendered.width,
    height: rendered.height,
    hasAlpha,
    alphaPreserved,
    changed: true,
    strategy,
  };
}
