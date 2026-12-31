import jsQR from "jsqr";

export const PIX_THERMAL_QR_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
export const PIX_THERMAL_QR_MIN_DIM = 120;
export const PIX_THERMAL_QR_MAX_DIM = 4096;
export const PIX_THERMAL_QR_STORAGE_PATH = "pix/thermal";

export const PIX_THERMAL_QR_FIELDS = [
  "pix_thermal_qr_url",
  "pix_thermal_qr_storage_path",
  "pix_thermal_qr_enabled",
  "pix_thermal_qr_merchant_name",
  "pix_thermal_qr_merchant_city",
  "pix_thermal_qr_txid",
  "pix_thermal_qr_payload_hash",
  "pix_thermal_qr_verified_at",
  "pix_thermal_qr_verified_by",
  "pix_thermal_qr_updated_at",
  "pix_thermal_qr_updated_by",
] as const;

const PNG_MAGIC_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const SENSITIVE_SETTING_KEYS = new Set([
  "mercadopago_token",
  "mp_access_token",
  "access_token",
  "accessToken",
  "secret",
  "token",
  "password",
  "apiKey",
  "store_pix_key",
  "pixKey",
]);

export function hasPngMagicBytes(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length < PNG_MAGIC_BYTES.length) return false;
  for (let i = 0; i < PNG_MAGIC_BYTES.length; i++) {
    if (bytes[i] !== PNG_MAGIC_BYTES[i]) return false;
  }
  return true;
}

/**
 * Computes standard EMVCo BR Code CRC16-CCITT-FALSE checksum (poly 0x1021, init 0xFFFF).
 */
export function computeEmvCrc16(payloadUpToCrcTag: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payloadUpToCrcTag.length; i++) {
    crc ^= (payloadUpToCrcTag.charCodeAt(i) & 0xff) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export function parseEmvTlv(raw: string): {
  ok: boolean;
  entries: Map<string, string>;
  error?: string;
} {
  const entries = new Map<string, string>();
  let idx = 0;
  while (idx < raw.length) {
    if (idx + 4 > raw.length) {
      return {
        ok: false,
        entries,
        error: "Estrutura do código PIX incompleta ou corrompida.",
      };
    }
    const id = raw.slice(idx, idx + 2);
    const lenStr = raw.slice(idx + 2, idx + 4);
    if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(lenStr)) {
      return {
        ok: false,
        entries,
        error: "O QR Code não segue o padrão EMVCo do PIX.",
      };
    }
    const len = parseInt(lenStr, 10);
    const valueStart = idx + 4;
    const valueEnd = valueStart + len;
    if (valueEnd > raw.length) {
      return {
        ok: false,
        entries,
        error: "Tamanho de campo inválido no código PIX.",
      };
    }
    entries.set(id, raw.slice(valueStart, valueEnd));
    idx = valueEnd;
  }
  return { ok: true, entries };
}

export function maskPixKey(rawKey?: string | null): string {
  const key = String(rawKey || "").trim();
  if (!key) return "";
  if (key.includes("@")) {
    const [local, domain] = key.split("@");
    const visible = local.slice(0, Math.min(2, local.length));
    return `${visible}***@${domain || "***"}`;
  }
  const digits = key.replace(/\D/g, "");
  if (digits.length >= 10 && digits.length <= 14) {
    return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
  }
  if (key.length <= 8) return "****";
  return `${key.slice(0, 4)}...${key.slice(-4)}`;
}

export async function sha256HexShort(text: string): Promise<string> {
  try {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const encoded = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest("SHA-256", encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
        .slice(0, 32);
    }
  } catch {
    // Fallback below
  }
  // Deterministic non-cryptographic fallback hash solely for audit change comparison
  let h1 = 0xdeadbeef ^ text.length;
  let h2 = 0x41c6ce57 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

export interface StaticPixPayloadMetadata {
  merchantName: string;
  merchantCity: string;
  maskedPixKey: string;
  txid: string;
  pointOfInitiation: string;
  hasAmount: boolean;
}

export type StaticPixValidationResult =
  | {
      ok: true;
      metadata: StaticPixPayloadMetadata;
    }
  | {
      ok: false;
      code:
        | "EMPTY"
        | "PLAIN_URL"
        | "NOT_PIX"
        | "INVALID_TLV"
        | "INVALID_CRC"
        | "DYNAMIC_PIX"
        | "FIXED_AMOUNT"
        | "INVALID_CURRENCY"
        | "INVALID_COUNTRY";
      error: string;
    };

/**
 * Strictly validates that a decoded QR Code string is a STATIC Brazilian PIX BR Code
 * WITHOUT a fixed amount, rejecting plain URLs, tracking QR codes, dynamic charges,
 * and fixed-value QR codes.
 */
export function validateStaticPixEmvPayload(rawPayload?: string | null): StaticPixValidationResult {
  const payload = String(rawPayload || "").trim();
  if (!payload) {
    return {
      ok: false,
      code: "EMPTY",
      error: "Não foi possível ler nenhum conteúdo neste QR Code.",
    };
  }

  const lower = payload.toLowerCase();
  if (
    lower.startsWith("http://") ||
    lower.startsWith("https://") ||
    lower.startsWith("www.") ||
    lower.includes("/acompanhar") ||
    lower.includes("/conferir-pedido") ||
    lower.includes("byjuliaaleixo.online")
  ) {
    return {
      ok: false,
      code: "PLAIN_URL",
      error:
        "Links comuns e QR Codes de acompanhamento não são aceitos. Envie um QR Code PIX estático gerado pelo seu banco.",
    };
  }

  if (!payload.startsWith("000201") || payload.length < 40) {
    return {
      ok: false,
      code: "NOT_PIX",
      error:
        "O conteúdo deste QR Code não é um código PIX válido (padrão EMVCo BR Code).",
    };
  }

  // Validate CRC16-CCITT checksum (tag 63 must be the final 8 characters: "6304XXXX")
  const crcIdx = payload.lastIndexOf("6304");
  if (crcIdx === -1 || crcIdx + 8 !== payload.length) {
    return {
      ok: false,
      code: "INVALID_CRC",
      error: "Código PIX incompleto: dígito verificador CRC16 ausente ou inválido.",
    };
  }
  const declaredCrc = payload.slice(crcIdx + 4).toUpperCase();
  const computedCrc = computeEmvCrc16(payload.slice(0, crcIdx + 4));
  if (declaredCrc !== computedCrc) {
    return {
      ok: false,
      code: "INVALID_CRC",
      error: "Código PIX corrompido: falha na verificação de integridade (CRC16).",
    };
  }

  const parsed = parseEmvTlv(payload);
  if (!parsed.ok) {
    return {
      ok: false,
      code: "INVALID_TLV",
      error: parsed.error || "Estrutura do código PIX inválida.",
    };
  }

  const tags = parsed.entries;
  const formatIndicator = tags.get("00");
  if (formatIndicator !== "01") {
    return {
      ok: false,
      code: "NOT_PIX",
      error: "Indicador de formato do código PIX inválido.",
    };
  }

  const pointOfInitiation = tags.get("01") || "";
  if (pointOfInitiation === "12") {
    return {
      ok: false,
      code: "DYNAMIC_PIX",
      error:
        "QR Code PIX dinâmico não é permitido. Gere um QR Code PIX estático sem valor fixo no aplicativo do banco.",
    };
  }

  // Locate PIX GUI inside Merchant Account Information (tags 26..51)
  let pixInfoEntries: Map<string, string> | null = null;
  for (const [tagId, value] of tags.entries()) {
    const num = Number(tagId);
    if (num >= 26 && num <= 51) {
      const sub = parseEmvTlv(value);
      if (sub.ok && (sub.entries.get("00") || "").toLowerCase() === "br.gov.bcb.pix") {
        pixInfoEntries = sub.entries;
        break;
      }
    }
  }

  if (!pixInfoEntries) {
    return {
      ok: false,
      code: "NOT_PIX",
      error: "Este QR Code não contém o identificador oficial do PIX (br.gov.bcb.pix).",
    };
  }

  // Subtag 25 inside PIX info denotes a dynamic URL-based charge
  const dynamicUrl = (pixInfoEntries.get("25") || "").trim();
  if (dynamicUrl) {
    return {
      ok: false,
      code: "DYNAMIC_PIX",
      error:
        "QR Code PIX de cobrança dinâmica não é compatível com vários pedidos. Utilize um QR Code PIX estático.",
    };
  }

  const currency = (tags.get("53") || "").trim();
  if (currency && currency !== "986") {
    return {
      ok: false,
      code: "INVALID_CURRENCY",
      error: "A moeda do código PIX deve ser Real brasileiro (BRL / 986).",
    };
  }

  const country = (tags.get("58") || "").trim().toUpperCase();
  if (country && country !== "BR") {
    return {
      ok: false,
      code: "INVALID_COUNTRY",
      error: "O país do código PIX deve ser Brasil (BR).",
    };
  }

  // Reject any fixed transaction amount (tag 54)
  const rawAmount = tags.get("54");
  if (rawAmount !== undefined && rawAmount.trim() !== "") {
    const parsedAmount = Number(rawAmount.trim().replace(",", "."));
    if (!Number.isFinite(parsedAmount) || parsedAmount > 0) {
      return {
        ok: false,
        code: "FIXED_AMOUNT",
        error:
          "QR Code com valor fixo não é permitido. Gere um QR Code PIX estático sem valor definido para reutilizar em vários pedidos.",
      };
    }
  }

  // Parse additional data field (tag 62) for TXID (subtag 05)
  let txid = "";
  const additionalData = tags.get("62");
  if (additionalData) {
    const sub62 = parseEmvTlv(additionalData);
    if (sub62.ok) {
      txid = String(sub62.entries.get("05") || "").trim().slice(0, 60);
    }
  }

  const merchantName = String(tags.get("59") || "").trim().slice(0, 120);
  const merchantCity = String(tags.get("60") || "").trim().slice(0, 60);
  const rawKey = String(pixInfoEntries.get("01") || "").trim();

  return {
    ok: true,
    metadata: {
      merchantName,
      merchantCity,
      maskedPixKey: maskPixKey(rawKey),
      txid,
      pointOfInitiation: pointOfInitiation || "11",
      hasAmount: false,
    },
  };
}

export function decodeQrFromImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number
): string | null {
  if (!data || width <= 0 || height <= 0) return null;
  const decoded = jsQR(data, width, height, {
    inversionAttempts: "attemptBoth",
  });
  return decoded?.data ? String(decoded.data).trim() : null;
}

export function isSafeThermalPixImageUrl(url?: string | null): boolean {
  const clean = String(url || "").trim();
  if (!clean) return false;
  if (clean.startsWith("https://")) return true;
  if (clean.startsWith("data:image/png;base64,")) return true;
  return false;
}

export function sanitizeAuditSettingsSnapshot(
  input: Record<string, any> | null | undefined
): Record<string, any> {
  if (!input || typeof input !== "object") return {};
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(input)) {
    if (SENSITIVE_SETTING_KEYS.has(key)) {
      result[key] = value ? "[PROTEGIDO]" : "";
      continue;
    }
    if (
      key.toLowerCase().includes("token") ||
      key.toLowerCase().includes("secret") ||
      key.toLowerCase().includes("password")
    ) {
      result[key] = value ? "[PROTEGIDO]" : "";
      continue;
    }
    result[key] = value;
  }
  return result;
}

export interface ValidatedStaticPixPngSuccess {
  ok: true;
  uploadFile: File;
  previewDataUrl: string;
  metadata: StaticPixPayloadMetadata & {
    payloadHash: string;
    width: number;
    height: number;
    sizeBytes: number;
  };
}

export interface ValidatedStaticPixPngError {
  ok: false;
  error: string;
}

const loadImageElement = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "sync";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Imagem PNG corrompida ou ilegível."));
    img.src = src;
  });

/**
 * Validates a user-selected PNG file on the client before upload:
 * 1. Verifies MIME type, PNG magic bytes, and file size (<= 2 MB)
 * 2. Verifies image integrity and dimensions (120–4096 px)
 * 3. Flattens any transparency onto pure white (#FFFFFF) preserving exact pixels/sharpness
 * 4. Decodes QR code (with extra quiet-zone retry if cropped tightly)
 * 5. Validates payload strictly as a STATIC PIX BR Code without fixed value
 */
export async function validateStaticPixPngFile(
  file: File
): Promise<ValidatedStaticPixPngSuccess | ValidatedStaticPixPngError> {
  if (!file) {
    return { ok: false, error: "Selecione uma imagem PNG para validar." };
  }

  const lowerName = String(file.name || "").toLowerCase();
  if (file.type !== "image/png" && !lowerName.endsWith(".png")) {
    return {
      ok: false,
      error: "Formato inválido. Envie exclusivamente uma imagem PNG (.png).",
    };
  }

  if (file.size <= 0) {
    return { ok: false, error: "O arquivo PNG enviado está vazio." };
  }

  if (file.size > PIX_THERMAL_QR_MAX_BYTES) {
    return {
      ok: false,
      error: "A imagem PNG excede o limite máximo de 2 MB.",
    };
  }

  let bytes: Uint8Array;
  try {
    const buf = await file.arrayBuffer();
    bytes = new Uint8Array(buf);
  } catch {
    return { ok: false, error: "Não foi possível ler os bytes do arquivo PNG." };
  }

  if (!hasPngMagicBytes(bytes)) {
    return {
      ok: false,
      error:
        "Arquivo inválido: o conteúdo interno não corresponde a uma imagem PNG legítima.",
    };
  }

  const objectUrl = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: "image/png" }));
  try {
    const img = await loadImageElement(objectUrl);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;

    if (
      width < PIX_THERMAL_QR_MIN_DIM ||
      height < PIX_THERMAL_QR_MIN_DIM ||
      width > PIX_THERMAL_QR_MAX_DIM ||
      height > PIX_THERMAL_QR_MAX_DIM
    ) {
      return {
        ok: false,
        error: `Dimensões inválidas (${width}×${height} px). Use uma imagem PNG entre ${PIX_THERMAL_QR_MIN_DIM}×${PIX_THERMAL_QR_MIN_DIM} px e ${PIX_THERMAL_QR_MAX_DIM}×${PIX_THERMAL_QR_MAX_DIM} px.`,
      };
    }

    // Draw onto pure white canvas to guarantee thermal-safe background with zero transparency
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      return { ok: false, error: "Falha ao processar a imagem no navegador." };
    }
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    // Check if the source PNG has transparent pixels
    const imageData = ctx.getImageData(0, 0, width, height);
    let decodedText = decodeQrFromImageData(imageData.data, width, height);

    // Retry with added white quiet-zone padding in case bank image is tightly cropped
    if (!decodedText) {
      const pad = Math.max(24, Math.round(Math.max(width, height) * 0.1));
      const padCanvas = document.createElement("canvas");
      padCanvas.width = width + pad * 2;
      padCanvas.height = height + pad * 2;
      const padCtx = padCanvas.getContext("2d", { willReadFrequently: true });
      if (padCtx) {
        padCtx.imageSmoothingEnabled = false;
        padCtx.fillStyle = "#FFFFFF";
        padCtx.fillRect(0, 0, padCanvas.width, padCanvas.height);
        padCtx.drawImage(canvas, pad, pad);
        const padData = padCtx.getImageData(0, 0, padCanvas.width, padCanvas.height);
        decodedText = decodeQrFromImageData(padData.data, padCanvas.width, padCanvas.height);
      }
    }

    if (!decodedText) {
      return {
        ok: false,
        error:
          "QR Code ilegível. Envie um PNG nítido, de alto contraste e com margem branca ao redor do código.",
      };
    }

    const pixCheck = validateStaticPixEmvPayload(decodedText);
    if ("error" in pixCheck) {
      return { ok: false, error: pixCheck.error };
    }

    // Export clean white-backed PNG blob (preserving sharp pixels & original aspect ratio)
    const cleanDataUrl = canvas.toDataURL("image/png");
    const cleanBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), "image/png")
    );
    const uploadFile = cleanBlob
      ? new File([cleanBlob], "pix_thermal_qr.png", { type: "image/png" })
      : file;

    const payloadHash = await sha256HexShort(decodedText);

    return {
      ok: true,
      uploadFile,
      previewDataUrl: cleanDataUrl,
      metadata: {
        ...pixCheck.metadata,
        payloadHash,
        width,
        height,
        sizeBytes: uploadFile.size,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || "Não foi possível validar a imagem PNG enviada.",
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
