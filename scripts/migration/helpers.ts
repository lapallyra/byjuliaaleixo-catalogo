import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  deserializeFirestoreValue,
  type SerializedDocRecord,
} from "../backup/serializer.js";

export const VALID_COMPANY_IDS = new Set([
  "madrinha",
  "pallyra",
  "guennita",
  "mimada",
  "tuttymimo",
  "lapallyra",
]);

export const SEEDED_MEASUREMENT_UNIT_CODES = new Set([
  "unid",
  "folha",
  "mm",
  "cm",
  "m",
  "mt",
  "ml",
  "l",
  "lt",
  "g",
  "kg",
  "rolo",
  "pct",
  "cx",
  "frasco",
  "impressao",
  "corte",
  "operacao",
  "outro",
  "minutos",
  "horas",
  "impressoes",
  "cortes",
  "operacoes",
]);

const UNIT_ALIASES: Record<string, string> = {
  un: "unid",
  und: "unid",
  unidade: "unid",
  unidades: "unid",
  uni: "unid",
  pc: "unid",
  pç: "unid",
  peca: "unid",
  peça: "unid",
  fl: "folha",
  folhas: "folha",
  metro: "m",
  metros: "m",
  centimetro: "cm",
  centimetros: "cm",
  milimetro: "mm",
  milimetros: "mm",
  litro: "l",
  litros: "l",
  mililitro: "ml",
  mililitros: "ml",
  grama: "g",
  gramas: "g",
  quilo: "kg",
  quilos: "kg",
  quilograma: "kg",
  quilogramas: "kg",
  pacote: "pct",
  pacotes: "pct",
  caixa: "cx",
  caixas: "cx",
  rolos: "rolo",
  frascos: "frasco",
  min: "minutos",
  minuto: "minutos",
  hora: "horas",
  h: "horas",
  hr: "horas",
  hrs: "horas",
  imp: "impressoes",
  impressão: "impressao",
  impressões: "impressoes",
  op: "operacoes",
  operação: "operacao",
  operações: "operacoes",
};

/**
 * Gera UUID determinístico (formato RFC 4122 versão 5 derivado de SHA-256)
 * para garantir 100% de idempotência em reexecuções e preservação de chaves estrangeiras.
 */
export function deterministicUuid(namespace: string, legacyKey: string): string {
  const hash = crypto
    .createHash("sha256")
    .update(`lapallyra:07a:${namespace}:${legacyKey}`)
    .digest();

  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;

  const hex = hash.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

export function asArray<T = unknown>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export function asString(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
}

export function asNullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return null;
}

export function asBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    if (lower === "true" || lower === "1" || lower === "sim") return true;
    if (lower === "false" || lower === "0" || lower === "nao" || lower === "não") return false;
  }
  if (typeof value === "number") return value !== 0;
  return fallback;
}

export function asFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const cleaned = value.trim().replace(/\s+/g, "");
    if (!cleaned) return null;
    // Suporta formato pt-BR ("1.234,56") e formato ISO ("1234.56")
    const normalized =
      cleaned.includes(",") && !cleaned.includes(".")
        ? cleaned.replace(",", ".")
        : cleaned.includes(",") && cleaned.includes(".")
        ? cleaned.replace(/\./g, "").replace(",", ".")
        : cleaned;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function asInteger(value: unknown, fallback = 0): number {
  const num = asFiniteNumber(value);
  return num === null ? fallback : Math.trunc(num);
}

export function toFixedDecimal(value: unknown, decimals: number, fallback = "0"): string {
  const num = asFiniteNumber(value);
  if (num === null) {
    const fb = asFiniteNumber(fallback) ?? 0;
    return fb.toFixed(decimals);
  }
  const factor = 10 ** decimals;
  const rounded = Math.round((num + Number.EPSILON) * factor) / factor;
  // Evita "-0.00"
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  return safe.toFixed(decimals);
}

export function toMoney(value: unknown, fallback = "0.00"): string {
  return toFixedDecimal(value, 2, fallback);
}

export function toNullableMoney(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const num = asFiniteNumber(value);
  if (num === null) return null;
  return toMoney(num);
}

export function toCost6(value: unknown, fallback = "0.000000"): string {
  return toFixedDecimal(value, 6, fallback);
}

export function toNullableCost6(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const num = asFiniteNumber(value);
  if (num === null) return null;
  return toCost6(num);
}

export function toQty3(value: unknown, fallback = "0.000"): string {
  return toFixedDecimal(value, 3, fallback);
}

export function toNullableQty3(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const num = asFiniteNumber(value);
  if (num === null) return null;
  return toQty3(num);
}

/**
 * Converte valor monetário para centavos exatos (BigInt), eliminando drift de ponto flutuante
 * nas conferências financeiras entre backup origem e PostgreSQL destino.
 */
export function toCentavos(value: unknown): bigint {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      const negative = trimmed.startsWith("-");
      const unsigned = negative ? trimmed.slice(1) : trimmed;
      const [intPart, fracRaw = ""] = unsigned.split(".");
      const fracPadded = (fracRaw + "000").slice(0, 3);
      let cents = BigInt(intPart) * 100n + BigInt(fracPadded.slice(0, 2));
      if (Number(fracPadded[2]) >= 5) {
        cents += 1n;
      }
      return negative ? -cents : cents;
    }
  }
  const num = asFiniteNumber(value);
  if (num === null) return 0n;
  return BigInt(Math.round(num * 100));
}

export function formatCentavosBrl(centavos: bigint): string {
  const negative = centavos < 0n;
  const abs = negative ? -centavos : centavos;
  const intPart = abs / 100n;
  const fracPart = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}R$ ${intPart.toString()}.${fracPart}`;
}

export function toMilliUnits(value: unknown): bigint {
  const num = asFiniteNumber(value);
  if (num === null) return 0n;
  return BigInt(Math.round(num * 1000));
}

export function toPgDate(value: unknown, fallback?: Date): Date {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value * 1000;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (typeof value === "string" && value.trim()) {
    const trimmed = value.trim();
    // YYYY-MM-DD sem horário -> interpreta no fuso America/Sao_Paulo (-03:00)
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const d = new Date(`${trimmed}T12:00:00-03:00`);
      if (!Number.isNaN(d.getTime())) return d;
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (typeof obj.seconds === "number") {
      return new Date(obj.seconds * 1000 + Math.floor(Number(obj.nanoseconds ?? 0) / 1e6));
    }
    if (typeof obj._seconds === "number") {
      return new Date(obj._seconds * 1000 + Math.floor(Number(obj._nanoseconds ?? 0) / 1e6));
    }
  }
  return fallback ?? new Date("2025-01-01T12:00:00-03:00");
}

export function toNullablePgDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === "string" && value.trim()) {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const d = new Date(`${trimmed}T12:00:00-03:00`);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (typeof obj.seconds === "number") {
      return new Date(obj.seconds * 1000 + Math.floor(Number(obj.nanoseconds ?? 0) / 1e6));
    }
    if (typeof obj._seconds === "number") {
      return new Date(obj._seconds * 1000 + Math.floor(Number(obj._nanoseconds ?? 0) / 1e6));
    }
  }
  return null;
}

export function toDateStr(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
  }
  const d = toNullablePgDate(value);
  if (!d) return null;
  // Converte para YYYY-MM-DD no fuso America/Sao_Paulo
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const year = parts.find((p) => p.type === "year")?.value ?? "2025";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

export function normalizeCompanyId(raw: unknown): {
  companyId: string;
  normalizedFromUnexpected: boolean;
  originalRaw: string | null;
} {
  const str = asNullableString(raw);
  if (!str) {
    return { companyId: "madrinha", normalizedFromUnexpected: false, originalRaw: null };
  }
  const lower = str.toLowerCase();
  if (VALID_COMPANY_IDS.has(lower)) {
    return { companyId: lower, normalizedFromUnexpected: false, originalRaw: str };
  }
  if (lower.includes("pallyra") && lower.includes("la")) {
    return { companyId: "lapallyra", normalizedFromUnexpected: false, originalRaw: str };
  }
  if (lower.includes("pallyra")) {
    return { companyId: "pallyra", normalizedFromUnexpected: false, originalRaw: str };
  }
  if (lower.includes("guennita")) {
    return { companyId: "guennita", normalizedFromUnexpected: false, originalRaw: str };
  }
  if (lower.includes("mimada")) {
    return { companyId: "mimada", normalizedFromUnexpected: false, originalRaw: str };
  }
  if (lower.includes("tutty")) {
    return { companyId: "tuttymimo", normalizedFromUnexpected: false, originalRaw: str };
  }
  if (lower.includes("madrinha")) {
    return { companyId: "madrinha", normalizedFromUnexpected: false, originalRaw: str };
  }
  return { companyId: "madrinha", normalizedFromUnexpected: true, originalRaw: str };
}

export function normalizeUnitCode(raw: unknown, fallback = "unid"): {
  unitCode: string;
  normalizedFromUnknown: boolean;
  originalRaw: string | null;
} {
  const str = asNullableString(raw);
  if (!str) {
    return { unitCode: fallback, normalizedFromUnknown: false, originalRaw: null };
  }
  const lower = str.toLowerCase().trim();
  if (SEEDED_MEASUREMENT_UNIT_CODES.has(lower)) {
    return { unitCode: lower, normalizedFromUnknown: false, originalRaw: str };
  }
  const mapped = UNIT_ALIASES[lower];
  if (mapped && SEEDED_MEASUREMENT_UNIT_CODES.has(mapped)) {
    return { unitCode: mapped, normalizedFromUnknown: false, originalRaw: str };
  }
  return { unitCode: fallback, normalizedFromUnknown: true, originalRaw: str };
}

export function normalizeDigits(raw: unknown): string | null {
  const str = asNullableString(raw);
  if (!str) return null;
  const digits = str.replace(/\D+/g, "");
  return digits.length > 0 ? digits : null;
}

export function normalizeDepartmentKey(raw: unknown): string | null {
  const str = asNullableString(raw);
  if (!str) return null;
  const normalized = str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return normalized.length > 0 ? normalized : null;
}

export function normalizeEmail(raw: unknown): string | null {
  const str = asNullableString(raw);
  return str ? str.toLowerCase() : null;
}

export function normalizeSlug(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface ParsedBackupDoc {
  record: SerializedDocRecord;
  data: Record<string, unknown>;
  parentDocId: string | null;
}

export function readSerializedNdjson(filePath: string): ParsedBackupDoc[] {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf8");
  const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const docs: ParsedBackupDoc[] = [];

  for (const line of lines) {
    const parsed = JSON.parse(line) as SerializedDocRecord;
    const deserialized = deserializeFirestoreValue(parsed.data);
    const parentDocId = parsed.parentPath
      ? parsed.parentPath.split("/").filter(Boolean).pop() ?? null
      : null;
    docs.push({
      record: parsed,
      data: asRecord(deserialized),
      parentDocId,
    });
  }
  return docs;
}

export interface BackupAuthUserRecord {
  uid: string;
  email: string | null;
  displayName: string | null;
  phoneNumber: string | null;
  disabled: boolean;
  emailVerified: boolean;
  customClaims?: Record<string, unknown>;
  providers?: string[];
  creationTime?: string | null;
  lastSignInTime?: string | null;
}

export function readAuthUsersNdjson(filePath: string): BackupAuthUserRecord[] {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf8");
  return raw
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as BackupAuthUserRecord);
}

export interface BackupStorageMetadataRecord {
  name: string;
  localRelativePath?: string;
  sizeBytes?: number;
  contentType?: string | null;
  sha256?: string | null;
  customMetadata?: Record<string, unknown>;
}

export function readStorageMetadataNdjson(filePath: string): BackupStorageMetadataRecord[] {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf8");
  return raw
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as BackupStorageMetadataRecord);
}

export function ensurePrivateDir(dirPath: string): void {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
}

export function writePrivateJsonAtomic(filePath: string, payload: unknown): void {
  ensurePrivateDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

export function sanitizePiiForLog(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email-redacted]")
    .replace(/\b\d{11,14}\b/g, "[doc-redacted]");
}
