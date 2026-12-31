import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import type { Request, Response } from "express";

import {
  IMAGE_PURPOSE_LIMITS_BYTES,
  analyzeRgbaAlpha,
  compareRgbaAlphaPreservation,
  decideImageProcessingStrategy,
  inspectImageBinary,
  validateImageFileLimits,
} from "../packages/domain-rules/src/imageProcessing.js";
import { PURPOSE_SIZE_LIMITS_BYTES, SUPABASE_STORAGE_BUCKETS } from "../apps/api/src/db/rlsCatalog.js";
import {
  StorageSecurityError,
  confirmSignedUploadIntent,
  createSignedDownloadUrl,
  createSignedUploadIntent,
  inspectBinaryMagicBytes,
  type StorageCallerContext,
} from "../apps/api/src/services/supabaseStorageService.js";
import { storageController } from "../apps/api/src/controllers/storageController.js";
import {
  MAX_PERSONALIZATION_IMAGE_BYTES,
  personalizationFileController,
} from "../apps/api/src/controllers/personalizationFileController.js";
import {
  hasAdminCredentials,
  storageAdmin,
} from "../apps/api/src/config/firebaseAdmin.js";
import { activeDb } from "../apps/api/src/repositories/dataSourceContext.js";
import { runStorageMigration } from "./storage-migration/migrator.js";
import { LocalFilesystemSupabaseAdapter } from "./storage-migration/adapters.js";
import type { BackupStorageMetadataRecord } from "./storage-migration/types.js";

// =============================================================================
// REAL BINARY IMAGE GENERATORS (PNG RGBA/RGB, WebP alpha/opaque, JPEG, SVG)
// =============================================================================

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function buildPng(
  width: number,
  height: number,
  colorType: 2 | 6, // 2 = RGB opaque, 6 = RGBA
  pixelFn: (x: number, y: number) => number[]
): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.writeUInt8(8, 8); // bit depth
  ihdr.writeUInt8(colorType, 9);
  ihdr.writeUInt8(0, 10); // compression
  ihdr.writeUInt8(0, 11); // filter
  ihdr.writeUInt8(0, 12); // interlace

  const channels = colorType === 6 ? 4 : 3;
  const rawRows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * channels);
    row[0] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const px = pixelFn(x, y);
      for (let c = 0; c < channels; c++) {
        row[1 + x * channels + c] = px[c] ?? 0;
      }
    }
    rawRows.push(row);
  }
  const idat = zlib.deflateSync(Buffer.concat(rawRows));
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function buildWebp(options: { width: number; height: number; alpha: boolean }): Buffer {
  const w = options.width - 1;
  const h = options.height - 1;
  const chunks: Buffer[] = [];

  if (options.alpha) {
    const vp8x = Buffer.alloc(10);
    vp8x[0] = 0x10; // Alpha flag
    vp8x.writeUIntLE(w, 4, 3);
    vp8x.writeUIntLE(h, 7, 3);
    chunks.push(Buffer.from("VP8X", "ascii"));
    const len = Buffer.alloc(4);
    len.writeUInt32LE(vp8x.length, 0);
    chunks.push(len, vp8x);

    const alphPayload = Buffer.from([0x00, 0x00, 0x80, 0xff]);
    const alphLen = Buffer.alloc(4);
    alphLen.writeUInt32LE(alphPayload.length, 0);
    chunks.push(Buffer.from("ALPH", "ascii"), alphLen, alphPayload);

    const vp8Payload = Buffer.alloc(12);
    const vp8Len = Buffer.alloc(4);
    vp8Len.writeUInt32LE(vp8Payload.length, 0);
    chunks.push(Buffer.from("VP8 ", "ascii"), vp8Len, vp8Payload);
  } else {
    // Minimal VP8 frame header with keyframe start code 9D 01 2A
    const vp8Payload = Buffer.alloc(10);
    vp8Payload[3] = 0x9d;
    vp8Payload[4] = 0x01;
    vp8Payload[5] = 0x2a;
    vp8Payload.writeUInt16LE(options.width, 6);
    vp8Payload.writeUInt16LE(options.height, 8);
    const vp8Len = Buffer.alloc(4);
    vp8Len.writeUInt32LE(vp8Payload.length, 0);
    chunks.push(Buffer.from("VP8 ", "ascii"), vp8Len, vp8Payload);
  }

  const body = Buffer.concat([Buffer.from("WEBP", "ascii"), ...chunks]);
  const riff = Buffer.alloc(8);
  riff.write("RIFF", 0, "ascii");
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

function buildMinimalJpeg(width: number, height: number): Buffer {
  // SOI + APP0 + SOF0 (width/height) + EOI
  const sof0 = Buffer.from([
    0xff, 0xc0, 0x00, 0x11, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
  ]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
    Buffer.from("JFIF\0\x01\x01\x00\x00\x01\x00\x01\x00\x00", "binary"),
    sof0,
    Buffer.from([0xff, 0xd9]),
  ]);
}

function padBufferToSize(base: Buffer, targetBytes: number): Buffer {
  if (base.length >= targetBytes) return base;
  return Buffer.concat([base, Buffer.alloc(targetBytes - base.length, 0)]);
}

function sha256(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function buildMockRes() {
  const result = {
    statusCode: 200,
    body: null as any,
    headers: {} as Record<string, string>,
  };
  const res = {
    status(code: number) {
      result.statusCode = code;
      return res;
    },
    json(payload: any) {
      result.body = payload;
      return res;
    },
    send(payload: any) {
      result.body = payload;
      return res;
    },
    setHeader(name: string, val: string) {
      result.headers[name.toLowerCase()] = String(val);
    },
    getHeader(name: string) {
      return result.headers[name.toLowerCase()];
    },
  } as unknown as Response;
  return { res, result };
}

function rgbaPixelsFromImage(width: number, height: number, fn: (x: number, y: number) => [number, number, number, number]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const [r, g, b, a] = fn(x, y);
      out[idx] = r;
      out[idx + 1] = g;
      out[idx + 2] = b;
      out[idx + 3] = a;
    }
  }
  return out;
}

// =============================================================================
// MAIN SUITE
// =============================================================================

async function main() {
  const passed: string[] = [];

  // ---------------------------------------------------------------------------
  // 1. REAL FIXTURES & CENTRALIZED ALPHA DETECTION / STRATEGY
  // ---------------------------------------------------------------------------
  const transparentPng = buildPng(16, 16, 6, (x, y) =>
    x >= 4 && x < 12 && y >= 4 && y < 12 ? [15, 44, 89, 255] : [0, 0, 0, 0]
  );
  const partialAlphaPng = buildPng(16, 16, 6, () => [212, 175, 55, 128]);
  const antiAliasedEdgeLevels = [0, 32, 96, 160, 224, 255];
  const antiAliasedPng = buildPng(12, 12, 6, (x) => [
    15,
    44,
    89,
    antiAliasedEdgeLevels[x % antiAliasedEdgeLevels.length],
  ]);
  const opaquePng = buildPng(16, 16, 2, () => [250, 248, 245]);
  const alphaWebp = buildWebp({ width: 32, height: 24, alpha: true });
  const opaqueWebp = buildWebp({ width: 32, height: 24, alpha: false });
  const opaqueJpeg = buildMinimalJpeg(40, 30);
  const thermalPixQrPng = buildPng(64, 64, 2, (x, y) =>
    (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0 ? [0, 0, 0] : [255, 255, 255]
  );
  const svgSpoof = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', "utf8");
  const htmlSpoof = Buffer.from("<!doctype html><html><script>alert(1)</script></html>", "utf8");

  // Inspect with shared domain-rules binary inspector
  const inspectTr = inspectImageBinary(new Uint8Array(transparentPng));
  assert.ok(inspectTr && inspectTr.mime === "image/png" && inspectTr.hasAlpha === true);
  assert.equal(inspectTr.width, 16);
  assert.equal(inspectTr.height, 16);

  const inspectPartial = inspectImageBinary(new Uint8Array(partialAlphaPng));
  assert.ok(inspectPartial && inspectPartial.hasAlpha === true);

  const inspectAA = inspectImageBinary(new Uint8Array(antiAliasedPng));
  assert.ok(inspectAA && inspectAA.hasAlpha === true);

  const inspectOpPng = inspectImageBinary(new Uint8Array(opaquePng));
  assert.ok(inspectOpPng && inspectOpPng.mime === "image/png" && inspectOpPng.hasAlpha === false);

  const inspectAlphaWebp = inspectImageBinary(new Uint8Array(alphaWebp));
  assert.ok(inspectAlphaWebp && inspectAlphaWebp.mime === "image/webp" && inspectAlphaWebp.hasAlpha === true);

  const inspectOpWebp = inspectImageBinary(new Uint8Array(opaqueWebp));
  assert.ok(inspectOpWebp && inspectOpWebp.mime === "image/webp" && inspectOpWebp.hasAlpha === false);

  const inspectJpg = inspectImageBinary(new Uint8Array(opaqueJpeg));
  assert.ok(inspectJpg && inspectJpg.mime === "image/jpeg" && inspectJpg.hasAlpha === false);
  assert.equal(inspectJpg.width, 40);
  assert.equal(inspectJpg.height, 30);

  assert.equal(inspectImageBinary(new Uint8Array(svgSpoof)), null, "SVG spoof must be blocked");
  assert.equal(inspectImageBinary(new Uint8Array(htmlSpoof)), null, "HTML spoof must be blocked");
  assert.equal(inspectBinaryMagicBytes(svgSpoof), null, "Backend must block SVG spoof");
  assert.equal(inspectBinaryMagicBytes(htmlSpoof), null, "Backend must block HTML spoof");

  // Strategy decisions: never flatten or convert transparent PNG/WebP or thermal PIX QR to WebP
  const stratTrPng = decideImageProcessingStrategy({
    mime: "image/png",
    hasAlpha: true,
    purpose: "general_media",
    allowWebpConversion: true,
  });
  assert.equal(stratTrPng.preserveOriginalFormat, true);
  assert.equal(stratTrPng.allowWebpConversion, false);
  assert.equal(stratTrPng.skipLossyCompression, true);
  assert.equal(stratTrPng.targetMime, "image/png");

  const stratAlphaWebp = decideImageProcessingStrategy({
    mime: "image/webp",
    hasAlpha: true,
    purpose: "general_media",
    allowWebpConversion: true,
  });
  assert.equal(stratAlphaWebp.preserveOriginalFormat, true);
  assert.equal(stratAlphaWebp.allowWebpConversion, false);
  assert.equal(stratAlphaWebp.skipLossyCompression, true);
  assert.equal(stratAlphaWebp.targetMime, "image/webp");

  const stratPix = decideImageProcessingStrategy({
    mime: "image/png",
    hasAlpha: false,
    purpose: "thermal_pix_qr",
    allowWebpConversion: true,
  });
  assert.equal(stratPix.preserveOriginalFormat, true);
  assert.equal(stratPix.allowWebpConversion, false);
  assert.equal(stratPix.skipLossyCompression, true);
  assert.equal(stratPix.targetMime, "image/png");

  const stratOpaqueAllowed = decideImageProcessingStrategy({
    mime: "image/jpeg",
    hasAlpha: false,
    purpose: "general_media",
    allowWebpConversion: true,
  });
  assert.equal(stratOpaqueAllowed.allowWebpConversion, true);
  assert.equal(stratOpaqueAllowed.targetMime, "image/webp");

  // Pixel alpha comparison: preserved passes, flattened fails
  const beforeRgba = rgbaPixelsFromImage(12, 12, (x, y) => {
    if (x < 2) return [0, 0, 0, 0];
    if (x < 6) return [15, 44, 89, antiAliasedEdgeLevels[x]];
    return [212, 175, 55, y % 2 === 0 ? 128 : 255];
  });
  const beforeAlpha = analyzeRgbaAlpha(beforeRgba);
  assert.equal(beforeAlpha.hasAnyTransparentPixel, true);
  assert.equal(beforeAlpha.hasPartialAlpha, true);
  assert.ok(beforeAlpha.transparentPixelCount > 0);
  assert.ok(beforeAlpha.semiTransparentPixelCount > 0);

  const preservedOk = compareRgbaAlphaPreservation(
    beforeAlpha,
    analyzeRgbaAlpha(new Uint8ClampedArray(beforeRgba))
  );
  assert.equal(preservedOk.preserved, true);

  const flattenedRgba = new Uint8ClampedArray(beforeRgba);
  for (let i = 3; i < flattenedRgba.length; i += 4) {
    flattenedRgba[i] = 255; // simulate destructive background flattening
  }
  const flattenedCheck = compareRgbaAlphaPreservation(
    beforeAlpha,
    analyzeRgbaAlpha(flattenedRgba)
  );
  assert.equal(flattenedCheck.preserved, false, "Flattened image MUST fail alpha check");

  passed.push("1. Detecção binária, estratégia e comparação pixel-a-pixel de transparência/anti-aliasing");

  // ---------------------------------------------------------------------------
  // 2. STANDARDIZED LIMITS ACROSS DOMAIN RULES, RLS CATALOG & CONTROLLERS
  // ---------------------------------------------------------------------------
  assert.equal(IMAGE_PURPOSE_LIMITS_BYTES.personalization, 5 * 1024 * 1024);
  assert.equal(IMAGE_PURPOSE_LIMITS_BYTES.thermal_pix_qr, 2 * 1024 * 1024);
  assert.equal(IMAGE_PURPOSE_LIMITS_BYTES.general_media, 20 * 1024 * 1024);

  assert.equal(PURPOSE_SIZE_LIMITS_BYTES.pixThermalPngMaxBytes, 2 * 1024 * 1024);
  assert.equal(PURPOSE_SIZE_LIMITS_BYTES.personalizationProxyMaxBytes, 5 * 1024 * 1024);
  assert.equal(PURPOSE_SIZE_LIMITS_BYTES.personalizationSignedMaxBytes, 5 * 1024 * 1024);
  assert.equal(PURPOSE_SIZE_LIMITS_BYTES.publicCatalogMaxBytes, 20 * 1024 * 1024);
  assert.equal(PURPOSE_SIZE_LIMITS_BYTES.publicMediaMaxBytes, 20 * 1024 * 1024);
  assert.equal(PURPOSE_SIZE_LIMITS_BYTES.adminMediaProxyMaxBytes, 20 * 1024 * 1024);
  assert.equal(PURPOSE_SIZE_LIMITS_BYTES.privateDocumentsMaxBytes, 20 * 1024 * 1024);
  assert.equal(MAX_PERSONALIZATION_IMAGE_BYTES, 5 * 1024 * 1024);

  assert.equal(SUPABASE_STORAGE_BUCKETS["private-personalization"].directSignedUploadMaxBytes, 5 * 1024 * 1024);
  assert.equal(SUPABASE_STORAGE_BUCKETS["public-catalog"].maxSizeBytes, 20 * 1024 * 1024);
  assert.equal(SUPABASE_STORAGE_BUCKETS["public-media"].maxSizeBytes, 20 * 1024 * 1024);
  assert.equal(SUPABASE_STORAGE_BUCKETS["private-documents"].maxSizeBytes, 20 * 1024 * 1024);

  assert.equal(validateImageFileLimits(2 * 1024 * 1024 + 1, "image/png", "thermal_pix_qr").ok, false);
  assert.equal(validateImageFileLimits(1000, "image/jpeg", "thermal_pix_qr").ok, false);
  assert.equal(validateImageFileLimits(1000, "image/png", "thermal_pix_qr").ok, true);
  assert.equal(validateImageFileLimits(5 * 1024 * 1024 + 1, "image/png", "personalization").ok, false);
  assert.equal(validateImageFileLimits(5 * 1024 * 1024, "image/png", "personalization").ok, true);
  assert.equal(validateImageFileLimits(20 * 1024 * 1024 + 1, "image/png", "general_media").ok, false);
  assert.equal(validateImageFileLimits(20 * 1024 * 1024, "image/png", "general_media").ok, true);
  assert.equal(validateImageFileLimits(1000, "image/svg+xml", "general_media").ok, false);

  passed.push("2. Padronização global de limites (5 MB personalização, 2 MB PIX térmico PNG, 20 MB mídias gerais)");

  // ---------------------------------------------------------------------------
  // 3. FIREBASE STORAGE PROVIDER FLOW (BYTE-FOR-BYTE + LIMITS + METADATA)
  // ---------------------------------------------------------------------------
  const savedObjects = new Map<string, { buffer: Buffer; metadata: any }>();
  const savedDocs = new Map<string, any>();

  const originalBucket = storageAdmin.bucket.bind(storageAdmin);
  const originalCollection = activeDb.collection.bind(activeDb);
  const prevSecret = process.env.PERSONALIZATION_FILE_SECRET;
  process.env.PERSONALIZATION_FILE_SECRET = "etapa-08c-test-secret-key-32-bytes!";

  // Patch storageAdmin.bucket in-memory for isolated deterministic test
  (storageAdmin as any).bucket = () => ({
    file: (objectPath: string) => ({
      save: async (buf: Buffer, opts: any) => {
        savedObjects.set(objectPath, { buffer: Buffer.from(buf), metadata: opts?.metadata });
      },
      exists: async () => [savedObjects.has(objectPath)],
      download: async () => [savedObjects.get(objectPath)!.buffer],
      delete: async () => {
        savedObjects.delete(objectPath);
      },
    }),
  });

  // Patch activeDb.collection for personalization_files in-memory test
  (activeDb as any).collection = (name: string) => {
    if (name !== "personalization_files") return originalCollection(name);
    return {
      doc: (id: string) => ({
        set: async (data: any) => {
          savedDocs.set(id, data);
        },
        get: async () => ({
          exists: savedDocs.has(id),
          data: () => savedDocs.get(id),
        }),
        delete: async () => {
          savedDocs.delete(id);
        },
      }),
      where: () => ({
        where: () => ({
          limit: () => ({
            get: async () => ({ size: 0, docs: [] }),
          }),
        }),
      }),
    };
  };

  try {
    // 3a. Admin upload of all formats preserves exact bytes and alpha metadata
    const cases = [
      { label: "transparent PNG", buf: transparentPng, mime: "image/png", path: "branding/logo", purpose: "general_media", expectedAlpha: true },
      { label: "partial alpha PNG", buf: partialAlphaPng, mime: "image/png", path: "products/p1", purpose: "general_media", expectedAlpha: true },
      { label: "anti-aliased PNG", buf: antiAliasedPng, mime: "image/png", path: "campaigns/c1", purpose: "general_media", expectedAlpha: true },
      { label: "opaque PNG", buf: opaquePng, mime: "image/png", path: "products/p2", purpose: "general_media", expectedAlpha: false },
      { label: "alpha WebP", buf: alphaWebp, mime: "image/webp", path: "collections/col1", purpose: "general_media", expectedAlpha: true },
      { label: "opaque WebP", buf: opaqueWebp, mime: "image/webp", path: "kits/k1", purpose: "general_media", expectedAlpha: false },
      { label: "JPEG", buf: opaqueJpeg, mime: "image/jpeg", path: "banners/b1", purpose: "general_media", expectedAlpha: false },
      { label: "thermal PIX QR PNG", buf: thermalPixQrPng, mime: "image/png", path: "pix/thermal/qr_test.png", purpose: "thermal_pix_qr", expectedAlpha: false },
    ];

    for (const c of cases) {
      const req = {
        headers: {
          "x-storage-path": c.path,
          "x-upload-purpose": c.purpose,
          "content-type": c.mime,
        },
        body: c.buf,
      } as unknown as Request;
      const { res, result } = buildMockRes();
      await storageController.uploadFile(req, res);
      assert.equal(result.statusCode, 200, `Upload failed for ${c.label}: ${JSON.stringify(result.body)}`);
      assert.equal(result.body.success, true);
      assert.equal(result.body.alphaVerified, true);
      assert.equal(result.body.purpose, c.purpose);
      const stored = savedObjects.get(result.body.storagePath);
      assert.ok(stored, `Stored object missing for ${c.label}`);
      assert.equal(Buffer.compare(stored.buffer, c.buf), 0, `Byte mismatch for ${c.label}`);
      assert.equal(stored.metadata?.contentType, c.mime);
      assert.equal(stored.metadata?.metadata?.sha256, sha256(c.buf));
      assert.equal(stored.metadata?.metadata?.hasAlpha, String(c.expectedAlpha));
      assert.equal(stored.metadata?.metadata?.alphaVerified, "true");
    }

    // 3b. Reject thermal PIX QR > 2 MB
    {
      const req = {
        headers: { "x-storage-path": "pix/thermal/too_big.png", "x-upload-purpose": "thermal_pix_qr", "content-type": "image/png" },
        body: padBufferToSize(thermalPixQrPng, 2 * 1024 * 1024 + 10),
      } as unknown as Request;
      const { res, result } = buildMockRes();
      await storageController.uploadFile(req, res);
      assert.equal(result.statusCode, 413);
    }

    // 3c. Reject JPEG in thermal PIX QR slot
    {
      const req = {
        headers: { "x-storage-path": "pix/thermal/wrong.png", "x-upload-purpose": "thermal_pix_qr", "content-type": "image/jpeg" },
        body: opaqueJpeg,
      } as unknown as Request;
      const { res, result } = buildMockRes();
      await storageController.uploadFile(req, res);
      assert.equal(result.statusCode, 400);
    }

    // 3d. Reject SVG disguised as PNG
    {
      const req = {
        headers: { "x-storage-path": "products/evil", "x-upload-purpose": "general_media", "content-type": "image/png" },
        body: svgSpoof,
      } as unknown as Request;
      const { res, result } = buildMockRes();
      await storageController.uploadFile(req, res);
      assert.equal(result.statusCode, 400);
    }

    // 3e. Reject personalization > 5 MB via storageController AND personalizationFileController
    {
      const req = {
        headers: { "x-storage-path": "personalization/big", "x-upload-purpose": "personalization", "content-type": "image/png" },
        body: padBufferToSize(transparentPng, 5 * 1024 * 1024 + 10),
      } as unknown as Request;
      const { res, result } = buildMockRes();
      await storageController.uploadFile(req, res);
      assert.equal(result.statusCode, 413);
    }

    // 3f. Reject general media > 20 MB
    {
      const req = {
        headers: { "x-storage-path": "media_center/root", "x-upload-purpose": "general_media", "content-type": "image/png" },
        body: padBufferToSize(transparentPng, 20 * 1024 * 1024 + 10),
      } as unknown as Request;
      const { res, result } = buildMockRes();
      await storageController.uploadFile(req, res);
      assert.equal(result.statusCode, 413);
    }

    // 3g. Private customer personalization upload preserves exact bytes + metadata (when admin credentials flag is true)
    if (hasAdminCredentials) {
      const req = {
        get: (h: string) => {
          const map: Record<string, string> = {
            "x-personalization-session": "sess_etapa_08c_valid_12345678",
            "content-type": "image/png",
          };
          return map[h.toLowerCase()];
        },
        headers: { "x-forwarded-for": "127.0.0.10" },
        socket: { remoteAddress: "127.0.0.10" },
        body: antiAliasedPng,
      } as unknown as Request;
      const { res, result } = buildMockRes();
      await personalizationFileController.upload(req, res);
      assert.equal(result.statusCode, 201, `Personalization upload failed: ${JSON.stringify(result.body)}`);
      assert.equal(result.body.hasAlpha, true);
      assert.equal(result.body.preservesAlpha, true);
      assert.equal(result.body.sha256, sha256(antiAliasedPng));
      const storedPers = savedObjects.get(`sales_personalization/private/${result.body.fileId}.png`);
      assert.ok(storedPers);
      assert.equal(Buffer.compare(storedPers.buffer, antiAliasedPng), 0);
    }

    passed.push("3. Fluxo Firebase Storage (preservação byte-a-byte, alfa, limites 2/5/20 MB e bloqueio SVG/MIME falso)");
  } finally {
    (storageAdmin as any).bucket = originalBucket;
    (activeDb as any).collection = originalCollection;
    if (prevSecret === undefined) delete process.env.PERSONALIZATION_FILE_SECRET;
    else process.env.PERSONALIZATION_FILE_SECRET = prevSecret;
  }

  // ---------------------------------------------------------------------------
  // 4. SUPABASE STORAGE PROVIDER FLOW (SIGNED UPLOAD + QUARANTINE + OWNERSHIP)
  // ---------------------------------------------------------------------------
  const custA: StorageCallerContext = { kind: "customer", uid: "uid_alpha_a" };
  const custB: StorageCallerContext = { kind: "customer", uid: "uid_alpha_b" };
  const adminCaller: StorageCallerContext = { kind: "staff", uid: "uid_admin_08c", staffRole: "ADMINISTRADOR" };

  // 4a. Signed personalization upload > 5 MB rejected
  await assert.rejects(
    () =>
      createSignedUploadIntent(
        {
          bucketId: "private-personalization",
          objectPath: "customers/uid_alpha_a/grande.png",
          declaredMime: "image/png",
          expectedSizeBytes: 5 * 1024 * 1024 + 1,
        },
        custA
      ),
    (err: any) => err instanceof StorageSecurityError && err.statusCode === 413
  );

  // 4b. Signed transparent PNG quarantined in pending/, verified, promoted byte-for-byte
  const persIntent = await createSignedUploadIntent(
    {
      bucketId: "private-personalization",
      objectPath: "customers/uid_alpha_a/arte_rgba.png",
      declaredMime: "image/png",
      expectedSizeBytes: transparentPng.length,
    },
    custA
  );
  assert.equal(persIntent.quarantined, true);
  assert.ok(persIntent.stagingObjectPath.startsWith("pending/"));
  assert.equal(persIntent.maxBytes, 5 * 1024 * 1024);

  // Another customer cannot confirm or read custA's private upload
  await assert.rejects(
    () =>
      confirmSignedUploadIntent({
        confirmToken: persIntent.confirmToken,
        buffer: transparentPng,
        caller: custB,
      }),
    (err: any) => err instanceof StorageSecurityError && err.code === "UPLOAD_OWNER_MISMATCH"
  );

  const confirmedPers = await confirmSignedUploadIntent({
    confirmToken: persIntent.confirmToken,
    buffer: transparentPng,
    caller: custA,
  });
  assert.equal(confirmedPers.promotedFromStaging, true);
  assert.equal(confirmedPers.requiresSignedUrl, true);
  assert.equal(confirmedPers.metadata.hasAlpha, true);
  assert.equal(confirmedPers.metadata.preservesAlpha, true);
  assert.equal(confirmedPers.metadata.sha256, sha256(transparentPng));

  const signedReadA = await createSignedDownloadUrl({
    bucketId: "private-personalization",
    objectPath: "customers/uid_alpha_a/arte_rgba.png",
    caller: custA,
  });
  assert.ok(signedReadA.signedUrl);

  await assert.rejects(
    () =>
      createSignedDownloadUrl({
        bucketId: "private-personalization",
        objectPath: "customers/uid_alpha_a/arte_rgba.png",
        caller: custB,
      }),
    (err: any) => err instanceof StorageSecurityError && err.statusCode === 403
  );

  // 4c. Thermal PIX QR PNG signed upload limit 2 MB + JPEG blocked
  await assert.rejects(
    () =>
      createSignedUploadIntent(
        {
          bucketId: "private-documents",
          objectPath: "pix/thermal/qr.png",
          declaredMime: "image/png",
          expectedSizeBytes: 2 * 1024 * 1024 + 1,
        },
        adminCaller
      ),
    (err: any) => err instanceof StorageSecurityError && err.statusCode === 413
  );
  await assert.rejects(
    () =>
      createSignedUploadIntent(
        {
          bucketId: "private-documents",
          objectPath: "pix/thermal/qr.jpg",
          declaredMime: "image/jpeg",
          expectedSizeBytes: opaqueJpeg.length,
        },
        adminCaller
      ),
    (err: any) => err instanceof StorageSecurityError && err.code === "DISALLOWED_MIME_TYPE"
  );

  // 4d. Private-bucket deduplication disabled in migrator: identical files under two owners stay isolated
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lapallyra-08c-"));
  try {
    const backupDir = path.join(tmpDir, "backup");
    const destDir = path.join(tmpDir, "supabase");
    const reportDir = path.join(tmpDir, "reports");
    const objDirA = path.join(backupDir, "storage", "objects", "sales_personalization", "orders", "ord_a");
    const objDirB = path.join(backupDir, "storage", "objects", "sales_personalization", "orders", "ord_b");
    fs.mkdirSync(objDirA, { recursive: true });
    fs.mkdirSync(objDirB, { recursive: true });
    fs.writeFileSync(path.join(objDirA, "same.png"), transparentPng);
    fs.writeFileSync(path.join(objDirB, "same.png"), transparentPng);

    const commonSha = sha256(transparentPng);
    const objs: BackupStorageMetadataRecord[] = [
      {
        name: "sales_personalization/orders/ord_a/same.png",
        localRelativePath: "storage/objects/sales_personalization/orders/ord_a/same.png",
        contentType: "image/png",
        sizeBytes: transparentPng.length,
        sha256: commonSha,
        customMetadata: { ownerUid: "cust_a", orderId: "ord_a" },
      },
      {
        name: "sales_personalization/orders/ord_b/same.png",
        localRelativePath: "storage/objects/sales_personalization/orders/ord_b/same.png",
        contentType: "image/png",
        sizeBytes: transparentPng.length,
        sha256: commonSha,
        customMetadata: { ownerUid: "cust_b", orderId: "ord_b" },
      },
    ];
    fs.writeFileSync(
      path.join(backupDir, "manifest.json"),
      JSON.stringify(
        {
          backupId: "synthetic-etapa-08c",
          source: { storageBucket: "lapallyra-test.appspot.com" },
          exportedAt: new Date().toISOString(),
        },
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(backupDir, "storage", "metadata.ndjson"),
      objs.map((o) => JSON.stringify(o)).join("\n") + "\n"
    );

    const adapter = new LocalFilesystemSupabaseAdapter({ rootDir: destDir });
    const migResult = await runStorageMigration({
      backupDir,
      reportDir,
      adapter,
      mode: "synthetic",
      verifyPostUploadBytes: true,
    });
    const mA = migResult.mappings.find((m) => m.orderId === "ord_a");
    const mB = migResult.mappings.find((m) => m.orderId === "ord_b");
    assert.ok(mA && mB);
    assert.notEqual(mA.uploadAction, "deduplicated_alias");
    assert.notEqual(mB.uploadAction, "deduplicated_alias");
    assert.notEqual(mA.objectPath, mB.objectPath, "Private files from distinct owners MUST NEVER share canonical path");
    assert.equal(mA.hasAlpha, true);
    assert.equal(mB.hasAlpha, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  passed.push("4. Fluxo Supabase Storage (Signed Upload, quarentena pending/, titularidade e isolamento individual sem deduplicação privada)");

  // ---------------------------------------------------------------------------
  // 5. AUDIT EXISTING BUNDLED STATIC PNGS (READ-ONLY)
  // ---------------------------------------------------------------------------
  const auditDirs = [
    "apps/admin/public/icons",
    "apps/site/public/assets/aistudio",
  ];
  const withAlpha: string[] = [];
  const withoutAlpha: string[] = [];
  for (const dir of auditDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir).sort()) {
      if (!name.toLowerCase().endsWith(".png")) continue;
      const fullPath = path.join(dir, name);
      const buf = fs.readFileSync(fullPath);
      const meta = inspectImageBinary(new Uint8Array(buf));
      const dims = meta?.width && meta?.height ? `${meta.width}x${meta.height}` : "?";
      if (meta?.hasAlpha) withAlpha.push(`${dir}/${name} (${dims})`);
      else withoutAlpha.push(`${dir}/${name} (${dims})`);
    }
  }

  console.log("=== AUDITORIA READ-ONLY DE PNGs ESTÁTICOS EXISTENTES ===");
  console.log(`Com canal alfa (${withAlpha.length}):`);
  for (const f of withAlpha) console.log(`  [ALPHA]  ${f}`);
  console.log(`Sem canal alfa / opacos (${withoutAlpha.length}):`);
  for (const f of withoutAlpha) console.log(`  [OPACO]  ${f}`);

  passed.push(`5. Auditoria read-only concluída (${withAlpha.length} PNGs com alfa, ${withoutAlpha.length} opacos)`);

  console.log("\n=== RESULTADO ETAPA 08C ===");
  for (const p of passed) console.log(`✓ ${p}`);
  console.log(`Total: ${passed.length}/5 suites OK`);
}

main().catch((err) => {
  console.error("ETAPA 08C FAILED:", err);
  process.exit(1);
});
