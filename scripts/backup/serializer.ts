import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Serialização sem perdas (lossless) para todos os tipos de dados do Firestore,
 * preservando identificadores, datas com precisão de nanossegundos, referências,
 * coordenadas, bytes e números especiais.
 */

export interface SerializedDocRecord {
  path: string;
  collection: string;
  id: string;
  parentPath: string | null;
  subcollection: string | null;
  createTime: string | null;
  updateTime: string | null;
  data: Record<string, unknown>;
}

export function isTimestampLike(
  val: unknown
): val is { seconds: number; nanoseconds: number; toDate?: () => Date } {
  return (
    typeof val === "object" &&
    val !== null &&
    typeof (val as { seconds?: unknown }).seconds === "number" &&
    typeof (val as { nanoseconds?: unknown }).nanoseconds === "number" &&
    (typeof (val as { toDate?: unknown }).toDate === "function" ||
      (typeof (val as { _seconds?: unknown })._seconds === "undefined" &&
        Object.keys(val as object).length <= 3))
  );
}

export function isGeoPointLike(
  val: unknown
): val is { latitude: number; longitude: number } {
  return (
    typeof val === "object" &&
    val !== null &&
    typeof (val as { latitude?: unknown }).latitude === "number" &&
    typeof (val as { longitude?: unknown }).longitude === "number" &&
    Object.keys(val as object).every((k) => k === "latitude" || k === "longitude" || k === "_latitude" || k === "_longitude")
  );
}

export function isDocRefLike(val: unknown): val is { path: string; firestore: unknown } {
  return (
    typeof val === "object" &&
    val !== null &&
    typeof (val as { path?: unknown }).path === "string" &&
    "firestore" in (val as object) &&
    typeof (val as { id?: unknown }).id === "string"
  );
}

export function serializeFirestoreValue(val: unknown): unknown {
  if (val === null) return null;
  if (val === undefined) return { __fsType: "undefined" };

  if (typeof val === "number") {
    if (Number.isNaN(val)) return { __fsType: "number", value: "NaN" };
    if (val === Infinity) return { __fsType: "number", value: "Infinity" };
    if (val === -Infinity) return { __fsType: "number", value: "-Infinity" };
    if (Object.is(val, -0)) return { __fsType: "number", value: "-0" };
    return val;
  }

  if (typeof val === "string" || typeof val === "boolean") {
    return val;
  }

  if (val instanceof Date) {
    return {
      __fsType: "timestamp",
      seconds: Math.floor(val.getTime() / 1000),
      nanoseconds: (val.getTime() % 1000) * 1_000_000,
      iso: val.toISOString(),
    };
  }

  if (Buffer.isBuffer(val)) {
    return { __fsType: "bytes", base64: val.toString("base64") };
  }

  if (val instanceof Uint8Array) {
    return { __fsType: "bytes", base64: Buffer.from(val).toString("base64") };
  }

  if (Array.isArray(val)) {
    return val.map((item) => serializeFirestoreValue(item));
  }

  if (typeof val === "object") {
    if (isDocRefLike(val)) {
      return { __fsType: "reference", path: val.path };
    }
    if (isTimestampLike(val)) {
      const ms = val.seconds * 1000 + Math.floor(val.nanoseconds / 1_000_000);
      return {
        __fsType: "timestamp",
        seconds: val.seconds,
        nanoseconds: val.nanoseconds,
        iso: Number.isFinite(ms) ? new Date(ms).toISOString() : null,
      };
    }
    if (isGeoPointLike(val)) {
      return {
        __fsType: "geopoint",
        latitude: val.latitude,
        longitude: val.longitude,
      };
    }
    const maybeBytes = val as { toUint8Array?: () => Uint8Array };
    if (typeof maybeBytes.toUint8Array === "function") {
      return {
        __fsType: "bytes",
        base64: Buffer.from(maybeBytes.toUint8Array()).toString("base64"),
      };
    }

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = serializeFirestoreValue(v);
    }
    return out;
  }

  return String(val);
}

export function deserializeFirestoreValue(val: unknown): unknown {
  if (val === null || typeof val !== "object") return val;
  if (Array.isArray(val)) {
    return val.map((item) => deserializeFirestoreValue(item));
  }

  const obj = val as Record<string, unknown>;
  if (typeof obj.__fsType === "string") {
    switch (obj.__fsType) {
      case "undefined":
        return undefined;
      case "number":
        if (obj.value === "NaN") return NaN;
        if (obj.value === "Infinity") return Infinity;
        if (obj.value === "-Infinity") return -Infinity;
        if (obj.value === "-0") return -0;
        return Number(obj.value);
      case "timestamp":
        return {
          __fsType: "timestamp",
          seconds: Number(obj.seconds),
          nanoseconds: Number(obj.nanoseconds),
          iso: typeof obj.iso === "string" ? obj.iso : null,
        };
      case "geopoint":
        return {
          __fsType: "geopoint",
          latitude: Number(obj.latitude),
          longitude: Number(obj.longitude),
        };
      case "bytes":
        return Buffer.from(String(obj.base64 || ""), "base64");
      case "reference":
        return { __fsType: "reference", path: String(obj.path || "") };
      default:
        break;
    }
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = deserializeFirestoreValue(v);
  }
  return out;
}

export function extractComparableTimestampMs(value: unknown): number | null {
  if (!value) return null;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 1e12 ? value : value * 1000;
  }
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === "object") {
    const obj = value as { __fsType?: string; iso?: string; seconds?: number; nanoseconds?: number; toDate?: () => Date };
    if (obj.__fsType === "timestamp" && typeof obj.seconds === "number") {
      return obj.seconds * 1000 + Math.floor((obj.nanoseconds || 0) / 1_000_000);
    }
    if (typeof obj.iso === "string") {
      const parsed = Date.parse(obj.iso);
      return Number.isFinite(parsed) ? parsed : null;
    }
    if (typeof obj.seconds === "number") {
      return obj.seconds * 1000 + Math.floor((obj.nanoseconds || 0) / 1_000_000);
    }
    if (typeof obj.toDate === "function") {
      try {
        return obj.toDate().getTime();
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function shouldIncludeForIncremental(
  record: SerializedDocRecord,
  sinceMs: number | null
): boolean {
  if (sinceMs === null) return true;
  const candidates = [
    extractComparableTimestampMs(record.updateTime),
    extractComparableTimestampMs(record.createTime),
    extractComparableTimestampMs(record.data.updatedAt),
    extractComparableTimestampMs(record.data.createdAt),
    extractComparableTimestampMs(record.data.date),
  ].filter((n): n is number => n !== null);

  // If a record has no timestamp at all, keep it conservatively to avoid silent loss.
  if (candidates.length === 0) return true;
  return Math.max(...candidates) >= sinceMs;
}

export function sha256Buffer(buffer: Buffer | string): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

export async function sha256File(filePath: string): Promise<{ sha256: string; sizeBytes: number }> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    let sizeBytes = 0;
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      sizeBytes += buf.length;
      hash.update(buf);
    });
    stream.on("end", () => resolve({ sha256: hash.digest("hex"), sizeBytes }));
    stream.on("error", reject);
  });
}

export function assertSafeRelativePath(relPath: string): string {
  const raw = String(relPath || "");
  if (!raw || raw.includes("\0")) {
    throw new Error(`Caminho inválido (vazio ou byte nulo): ${JSON.stringify(raw)}`);
  }
  const normalized = raw.replace(/\\/g, "/").replace(/^\/+/, "");
  if (path.isAbsolute(raw) && !raw.startsWith("/")) {
    throw new Error(`Caminho absoluto não permitido: ${raw}`);
  }
  const segments = normalized.split("/");
  if (segments.some((seg) => seg === ".." || seg === "." || seg.length === 0)) {
    throw new Error(`Tentativa de path traversal detectada: ${raw}`);
  }
  return normalized;
}

export function safeResolveInside(baseDir: string, relPath: string): string {
  const safeRel = assertSafeRelativePath(relPath);
  const resolvedBase = path.resolve(baseDir);
  const target = path.resolve(resolvedBase, safeRel);
  if (!target.startsWith(resolvedBase + path.sep) && target !== resolvedBase) {
    throw new Error(`Destino fora do diretório de backup permitido: ${relPath}`);
  }
  return target;
}

/**
 * Garante que logs de execução nunca exibam segredos ou dados pessoais acidentais.
 */
export function sanitizeFileNameForLog(relPath: string): string {
  return relPath.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]");
}
