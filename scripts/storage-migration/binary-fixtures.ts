import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { eq, sql } from "drizzle-orm";
import * as schema from "../../apps/api/src/db/schema.js";
import { safeResolveInside, sha256Buffer } from "../backup/serializer.js";
import type { MigrationDb } from "../migration/types.js";
import {
  OFFICIAL_FIREBASE_STORAGE_BUCKET,
  buildLegacyFirebaseUrls,
} from "./classifier.js";
import type { BackupStorageMetadataRecord } from "./types.js";

// =============================================================================
// Geradores de Binários 100% Reais e Válidos (PNG RGBA/tRNS, WebP VP8X, JPEG, PDF)
// =============================================================================

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Gera um PNG RGBA real (colorType = 6) com canal alfa verdadeiro e CRC32 válido.
 */
export function createValidRgbaPng(
  width: number,
  height: number,
  rgba: [number, number, number, number] = [15, 44, 89, 128],
  salt = 0
): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colorType 6 = RGBA (truecolor with alpha)
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4;
      raw[px] = (rgba[0] + x + salt) & 0xff;
      raw[px + 1] = (rgba[1] + y) & 0xff;
      raw[px + 2] = rgba[2];
      // Metade dos pixels semi-transparentes (canal alfa preservado)
      raw[px + 3] = (x + y) % 2 === 0 ? 0 : rgba[3];
    }
  }

  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", compressed),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Gera um PNG indexado real (colorType = 3) com chunk tRNS de transparência.
 */
export function createValidIndexedTrnsPng(width: number, height: number): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 3; // indexed-color
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // Paleta de 2 cores: [0] transparente, [1] Dourado Nobre #D4AF37
  const plte = Buffer.from([0x00, 0x00, 0x00, 0xd4, 0xaf, 0x37]);
  const trns = Buffer.from([0x00, 0xff]);

  const stride = 1 + width;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < width; x++) {
      raw[y * stride + 1 + x] = (x + y) % 2;
    }
  }

  return Buffer.concat([
    sig,
    makePngChunk("IHDR", ihdr),
    makePngChunk("PLTE", plte),
    makePngChunk("tRNS", trns),
    makePngChunk("IDAT", zlib.deflateSync(raw)),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Gera um WebP VP8X válido com dimensões exatas e bit de canal alfa configurável.
 */
export function createValidWebpWithAlpha(
  width: number,
  height: number,
  hasAlpha = true,
  tag = "LA_PALLYRA"
): Buffer {
  const vp8xPayload = Buffer.alloc(10);
  vp8xPayload[0] = hasAlpha ? 0x10 : 0x00; // bit 4 = Alpha
  const wMinus1 = Math.max(0, width - 1);
  const hMinus1 = Math.max(0, height - 1);
  vp8xPayload[4] = wMinus1 & 0xff;
  vp8xPayload[5] = (wMinus1 >> 8) & 0xff;
  vp8xPayload[6] = (wMinus1 >> 16) & 0xff;
  vp8xPayload[7] = hMinus1 & 0xff;
  vp8xPayload[8] = (hMinus1 >> 8) & 0xff;
  vp8xPayload[9] = (hMinus1 >> 16) & 0xff;

  const vp8xChunk = Buffer.concat([
    Buffer.from("VP8X", "ascii"),
    Buffer.from([10, 0, 0, 0]),
    vp8xPayload,
  ]);

  const rawTag = Buffer.from(tag, "utf8");
  const paddedTag = rawTag.length % 2 === 1 ? Buffer.concat([rawTag, Buffer.from([0])]) : rawTag;
  const alphLen = Buffer.alloc(4);
  alphLen.writeUInt32LE(paddedTag.length, 0);
  const alphChunk = Buffer.concat([Buffer.from("ALPH", "ascii"), alphLen, paddedTag]);

  const body = Buffer.concat([Buffer.from("WEBP", "ascii"), vp8xChunk, alphChunk]);
  const riffSize = Buffer.alloc(4);
  riffSize.writeUInt32LE(body.length, 0);
  return Buffer.concat([Buffer.from("RIFF", "ascii"), riffSize, body]);
}

/**
 * Gera um JPEG válido com header JFIF + segmento SOF0 contendo altura/largura exatas.
 */
export function createValidJpeg(width: number, height: number, comment = "LA_PALLYRA"): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  const app0 = Buffer.from([
    0xff, 0xe0, 0x00, 0x10,
    0x4a, 0x46, 0x49, 0x46, 0x00, // JFIF\0
    0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  ]);

  const commentBytes = Buffer.from(comment, "utf8");
  const comLen = Buffer.alloc(2);
  comLen.writeUInt16BE(commentBytes.length + 2, 0);
  const com = Buffer.concat([Buffer.from([0xff, 0xfe]), comLen, commentBytes]);

  // SOF0 (Baseline DCT)
  const sof0 = Buffer.alloc(19);
  sof0[0] = 0xff;
  sof0[1] = 0xc0;
  sof0.writeUInt16BE(17, 2);
  sof0[4] = 8; // precision
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 3; // 3 components YCbCr
  sof0[10] = 1; sof0[11] = 0x11; sof0[12] = 0;
  sof0[13] = 2; sof0[14] = 0x11; sof0[15] = 1;
  sof0[16] = 3; sof0[17] = 0x11; sof0[18] = 1;

  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([soi, app0, com, sof0, eoi]);
}

/**
 * Gera um PDF 1.4 válido com assinatura `%PDF-1.4` e `%%EOF`.
 */
export function createValidPdf(title: string, bodyText: string): Buffer {
  const safeTitle = title.replace(/[()\\]/g, "");
  const safeBody = bodyText.replace(/[()\\]/g, "");
  const content = [
    "%PDF-1.4",
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    `3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >> endobj`,
    `4 0 obj << /Length ${safeBody.length + 32} >> stream`,
    `BT /F1 12 Tf 72 720 Td (${safeTitle}: ${safeBody}) Tj ET`,
    "endstream endobj",
    "trailer << /Root 1 0 R >>",
    "%%EOF",
    "",
  ].join("\n");
  return Buffer.from(content, "utf8");
}

export interface SyntheticStorageFixtureSummary {
  totalMetadataEntries: number;
  expectedValidObjects: number;
  expectedDeduplicatedAliases: number;
  expectedQuarantinedObjects: number;
  keyPaths: {
    productPngAlpha: string;
    productPngDuplicate: string;
    legacyGuennitaJpg: string;
    legacyMimadaWebp: string;
    legacyPallyraTrnsPng: string;
    institutionalPdf: string;
    personalizationPfPng: string;
    customerPrivatePng: string;
    receiptPdf: string;
    orderPdf: string;
    legacyPixNoExt: string;
    corruptedShaPng: string;
    disguisedSvgPng: string;
    missingObjectPng: string;
    invalidExeBinary: string;
  };
  originalBuffersByPath: Map<string, Buffer>;
}

/**
 * Sobrepõe um conjunto completo e realista de binários Firebase Storage no diretório de backup
 * e atualiza os registros do banco PostgreSQL experimental com URLs legadas do Firebase Storage
 * (incluindo referências duplicadas, arquivos privados e marcas históricas).
 */
export async function applySyntheticStorageOverlay(params: {
  backupDir: string;
  db?: MigrationDb | null;
  includeCorruptedFixtures?: boolean;
}): Promise<SyntheticStorageFixtureSummary> {
  const { backupDir, db } = params;
  const includeCorrupted = params.includeCorruptedFixtures ?? true;
  const originalBuffersByPath = new Map<string, Buffer>();

  const productPngBuf = createValidRgbaPng(128, 128, [15, 44, 89, 180], 1);
  const guennitaJpgBuf = createValidJpeg(800, 600, "GUENNITA_LEGACY_CATALOG");
  const mimadaWebpBuf = createValidWebpWithAlpha(320, 240, true, "MIMADA_KIT_WEBP");
  const pallyraTrnsPngBuf = createValidIndexedTrnsPng(96, 96);
  const variationPngBuf = createValidRgbaPng(64, 64, [212, 175, 55, 220], 2);
  const kitWebpBuf = createValidWebpWithAlpha(600, 600, true, "KIT_PADRINHOS_2026");
  const addonPngBuf = createValidRgbaPng(48, 48, [212, 175, 55, 200], 3);
  const collectionJpgBuf = createValidJpeg(1080, 720, "COLECAO_CASAMENTO");

  const bannerWebpBuf = createValidWebpWithAlpha(1920, 600, false, "HERO_BANNER_2026");
  const campaignJpgBuf = createValidJpeg(1200, 400, "CAMPANHA_DIA_MAES");
  const commemorativePngBuf = createValidRgbaPng(512, 256, [15, 44, 89, 255], 4);
  const sobrenosJpgBuf = createValidJpeg(1024, 768, "ATELIE_LA_PALLYRA");
  const mediaLogoPngBuf = createValidRgbaPng(256, 256, [212, 175, 55, 190], 5);
  const institutionalPdfBuf = createValidPdf(
    "LA PALLYRA Catalogo 2026",
    "Catalogo Institucional Publico de Personalizados Corporativos"
  );

  const pfArtworkPngBuf = createValidRgbaPng(200, 200, [15, 44, 89, 160], 6);
  const artApprovalPngBuf = createValidRgbaPng(400, 300, [27, 37, 55, 210], 7);
  const sessionWebpBuf = createValidWebpWithAlpha(240, 240, true, "SESSION_MONOGRAMA");
  const customerPrivatePngBuf = createValidRgbaPng(160, 160, [15, 44, 89, 150], 8);

  const receiptPdfBuf = createValidPdf(
    "Comprovante PIX MD2026001",
    "Pagamento confirmado R$ 450,00 - Cliente privado"
  );
  const orderPdfBuf = createValidPdf(
    "Espelho Pedido MD2026001",
    "Detalhes privados de producao e entrega"
  );
  const fiscalPdfBuf = createValidPdf("NF-e 0001", "Documento fiscal privado LA PALLYRA");
  const pixNoExtPngBuf = createValidRgbaPng(180, 180, [0, 0, 0, 255], 9);
  const b2bPdfBuf = createValidPdf("Contrato B2B ACME RH", "Fornecimento corporativo CNPJ");

  const keyPaths = {
    productPngAlpha: "products/caneca-porcelana-transparente.png",
    productPngDuplicate: "products/caneca-porcelana-duplicada.png",
    legacyGuennitaJpg: "produtos/guennita/taça dourada histórica.jpg",
    legacyMimadaWebp: "produtos/mimada/kit-madrinha-luxo.webp",
    legacyPallyraTrnsPng: "produtos/pallyra/caixa-cartonada-trns.png",
    institutionalPdf: "institutional/catalogo-corporativo-2026.pdf",
    personalizationPfPng: "sales_personalization/pf_a1b2c3d4e5f60708090a0b0c0d0e0f10.png",
    customerPrivatePng: "customers/uid-cliente-pf-1/brasao-familia.png",
    receiptPdf: "receipts/comprovante-pix-MD2026001.pdf",
    orderPdf: "order_pdfs/pedido-MD2026001.pdf",
    legacyPixNoExt: "pix/1779211108135",
    corruptedShaPng: "products/corrompido-sha.png",
    disguisedSvgPng: "products/falso-svg.png",
    missingObjectPng: "media_center/arquivo-ausente.png",
    invalidExeBinary: "documents/binario-invalido.exe",
  };

  interface FixtureSpec {
    name: string;
    buffer: Buffer | null; // null = ausente em disco
    contentType: string | null;
    overrideSha256?: string;
    customMetadata?: Record<string, string>;
    updated?: string;
  }

  const baseTime = "2026-03-10T14:00:00.000Z";
  const specs: FixtureSpec[] = [
    // public-catalog
    { name: keyPaths.productPngAlpha, buffer: productPngBuf, contentType: "image/png", updated: baseTime },
    { name: keyPaths.productPngDuplicate, buffer: productPngBuf, contentType: "image/png", updated: baseTime },
    { name: keyPaths.legacyGuennitaJpg, buffer: guennitaJpgBuf, contentType: "image/jpeg", updated: baseTime },
    { name: keyPaths.legacyMimadaWebp, buffer: mimadaWebpBuf, contentType: "image/webp", updated: baseTime },
    { name: keyPaths.legacyPallyraTrnsPng, buffer: pallyraTrnsPngBuf, contentType: "image/png", updated: baseTime },
    { name: "variations/cor-azul-royal.png", buffer: variationPngBuf, contentType: "image/png", updated: baseTime },
    { name: "kits/kit-padrinhos-2026.webp", buffer: kitWebpBuf, contentType: "image/webp", updated: baseTime },
    { name: "addons/laco-cetim-dourado.png", buffer: addonPngBuf, contentType: "image/png", updated: baseTime },
    { name: "collections/colecao-casamento-cover.jpg", buffer: collectionJpgBuf, contentType: "image/jpeg", updated: baseTime },

    // public-media
    { name: "banners/hero-principal-2026.webp", buffer: bannerWebpBuf, contentType: "image/webp", updated: baseTime },
    { name: "campaigns/dia-das-maes-banner.jpg", buffer: campaignJpgBuf, contentType: "image/jpeg", updated: baseTime },
    { name: "datas_comemorativas/natal-2026.png", buffer: commemorativePngBuf, contentType: "image/png", updated: baseTime },
    { name: "sobrenos/atelie-la-pallyra.jpg", buffer: sobrenosJpgBuf, contentType: "image/jpeg", updated: baseTime },
    { name: "media_center/logo-transparente.png", buffer: mediaLogoPngBuf, contentType: "image/png", updated: baseTime },
    { name: keyPaths.institutionalPdf, buffer: institutionalPdfBuf, contentType: "application/pdf", updated: baseTime },

    // private-personalization
    {
      name: keyPaths.personalizationPfPng,
      buffer: pfArtworkPngBuf,
      contentType: "image/png",
      customMetadata: {
        fileId: "pf_a1b2c3d4e5f60708090a0b0c0d0e0f10",
        ownerUid: "uid-cliente-pf-1",
      },
      updated: baseTime,
    },
    { name: "art-approvals/MD2026001/arte-v1-aprovacao.png", buffer: artApprovalPngBuf, contentType: "image/png", updated: baseTime },
    { name: "sessions/sess_abc123/rascunho-monograma.webp", buffer: sessionWebpBuf, contentType: "image/webp", updated: baseTime },
    {
      name: keyPaths.customerPrivatePng,
      buffer: customerPrivatePngBuf,
      contentType: "image/png",
      customMetadata: { ownerUid: "uid-cliente-pf-1" },
      updated: baseTime,
    },

    // private-documents
    {
      name: keyPaths.receiptPdf,
      buffer: receiptPdfBuf,
      contentType: "application/pdf",
      customMetadata: { ownerUid: "uid-cliente-pf-1" },
      updated: baseTime,
    },
    { name: keyPaths.orderPdf, buffer: orderPdfBuf, contentType: "application/pdf", updated: baseTime },
    { name: "fiscal/nfe-2026-0001.pdf", buffer: fiscalPdfBuf, contentType: "application/pdf", updated: baseTime },
    { name: keyPaths.legacyPixNoExt, buffer: pixNoExtPngBuf, contentType: "application/octet-stream", updated: baseTime },
    { name: "b2b/contrato-acme-rh.pdf", buffer: b2bPdfBuf, contentType: "application/pdf", updated: baseTime },
  ];

  if (includeCorrupted) {
    const validPngForTamper = createValidRgbaPng(32, 32, [10, 20, 30, 255], 99);
    specs.push(
      {
        name: keyPaths.corruptedShaPng,
        buffer: validPngForTamper,
        contentType: "image/png",
        overrideSha256: "0000000000000000000000000000000000000000000000000000000000000000",
        updated: baseTime,
      },
      {
        name: keyPaths.disguisedSvgPng,
        buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', "utf8"),
        contentType: "image/png",
        updated: baseTime,
      },
      {
        name: keyPaths.missingObjectPng,
        buffer: null,
        contentType: "image/png",
        overrideSha256: "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
        updated: baseTime,
      },
      {
        name: keyPaths.invalidExeBinary,
        buffer: Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0xff, 0xff, 0x00, 0x00]),
        contentType: "application/octet-stream",
        updated: baseTime,
      }
    );
  }

  const metaRecords: BackupStorageMetadataRecord[] = [];

  for (const spec of specs) {
    const localRelativePath = `storage/objects/${spec.name}`;
    if (spec.buffer !== null) {
      const abs = safeResolveInside(backupDir, localRelativePath);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, spec.buffer);
      originalBuffersByPath.set(spec.name, spec.buffer);
    }

    const realSha = spec.buffer ? sha256Buffer(spec.buffer) : "0".repeat(64);
    metaRecords.push({
      name: spec.name,
      localRelativePath,
      sizeBytes: spec.buffer ? spec.buffer.length : 1024,
      declaredSizeBytes: spec.buffer ? spec.buffer.length : 1024,
      contentType: spec.contentType,
      timeCreated: spec.updated || baseTime,
      updated: spec.updated || baseTime,
      customMetadata: spec.customMetadata || null,
      sha256: spec.overrideSha256 || realSha,
    });
  }

  const metaPath = path.join(backupDir, "storage", "metadata.ndjson");
  fs.mkdirSync(path.dirname(metaPath), { recursive: true });
  fs.writeFileSync(
    metaPath,
    metaRecords.map((r) => JSON.stringify(r)).join("\n") + "\n",
    "utf8"
  );

  // Vincula URLs legadas do Firebase Storage no PostgreSQL experimental para testar
  // atualização relacional + deduplicação de referências + proteção de privados
  if (db) {
    const legacyUrl = (p: string, style: 0 | 1 | 2 = 0) =>
      buildLegacyFirebaseUrls(p, OFFICIAL_FIREBASE_STORAGE_BUCKET)[style];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (db as any).transaction(async (tx: any) => {
      await tx.execute(sql`SET LOCAL app.backend_service = 'true'`);

      const allProducts = await tx.select().from(schema.products);
      if (allProducts[0]) {
        await tx
          .update(schema.products)
          .set({
            mainImage: legacyUrl(keyPaths.productPngAlpha, 0),
            hoverImage: legacyUrl(keyPaths.legacyGuennitaJpg, 1),
            galleryImages: [
              legacyUrl(keyPaths.productPngAlpha, 0),
              legacyUrl(keyPaths.legacyMimadaWebp, 0),
              legacyUrl(keyPaths.legacyPallyraTrnsPng, 1),
            ],
          })
          .where(eq(schema.products.id, allProducts[0].id));
      }
      if (allProducts[1]) {
        // Segunda referência duplicada apontando para a mesma imagem PNG de produto + imagem de kit
        await tx
          .update(schema.products)
          .set({
            mainImage: legacyUrl(keyPaths.productPngAlpha, 1),
            hoverImage: legacyUrl("kits/kit-padrinhos-2026.webp", 0),
            galleryImages: [legacyUrl(keyPaths.productPngDuplicate, 0)],
          })
          .where(eq(schema.products.id, allProducts[1].id));
      }

      const allVarOpts = await tx.select().from(schema.productVariationOptions);
      if (allVarOpts[0]) {
        await tx
          .update(schema.productVariationOptions)
          .set({ imageUrl: legacyUrl("variations/cor-azul-royal.png", 0) })
          .where(eq(schema.productVariationOptions.id, allVarOpts[0].id));
      }

      const allAddons = await tx.select().from(schema.addons);
      if (allAddons[0]) {
        await tx
          .update(schema.addons)
          .set({ imageUrl: legacyUrl("addons/laco-cetim-dourado.png", 0) })
          .where(eq(schema.addons.id, allAddons[0].id));
      }

      const allCollections = await tx.select().from(schema.productCollections);
      if (allCollections[0]) {
        await tx
          .update(schema.productCollections)
          .set({
            coverImage: legacyUrl("collections/colecao-casamento-cover.jpg", 0),
            bannerImage: legacyUrl("banners/hero-principal-2026.webp", 0),
          })
          .where(eq(schema.productCollections.id, allCollections[0].id));
      }

      const allCampaigns = await tx.select().from(schema.campaigns);
      if (allCampaigns[0]) {
        await tx
          .update(schema.campaigns)
          .set({
            imageUrl: legacyUrl("campaigns/dia-das-maes-banner.jpg", 0),
            mobileImageUrl: legacyUrl("banners/hero-principal-2026.webp", 1),
          })
          .where(eq(schema.campaigns.id, allCampaigns[0].id));
      }

      const allPromo = await tx.select().from(schema.promotionalCampaigns);
      if (allPromo[0]) {
        await tx
          .update(schema.promotionalCampaigns)
          .set({
            bannerUrl: legacyUrl("campaigns/dia-das-maes-banner.jpg", 1),
            bannerMobileUrl: legacyUrl("banners/hero-principal-2026.webp", 0),
          })
          .where(eq(schema.promotionalCampaigns.id, allPromo[0].id));
      }

      const allComm = await tx.select().from(schema.commemorativeDates);
      if (allComm[0]) {
        await tx
          .update(schema.commemorativeDates)
          .set({ bannerUrl: legacyUrl("datas_comemorativas/natal-2026.png", 0) })
          .where(eq(schema.commemorativeDates.id, allComm[0].id));
      }

      const allGiftLists = await tx.select().from(schema.giftLists);
      if (allGiftLists[0]) {
        await tx
          .update(schema.giftLists)
          .set({ bannerUrl: legacyUrl("banners/hero-principal-2026.webp", 0) })
          .where(eq(schema.giftLists.id, allGiftLists[0].id));
      }

      const allGiftItems = await tx.select().from(schema.giftListItems);
      if (allGiftItems[0]) {
        await tx
          .update(schema.giftListItems)
          .set({ imageUrl: legacyUrl(keyPaths.productPngAlpha, 0) })
          .where(eq(schema.giftListItems.id, allGiftItems[0].id));
      }

      const allMedia = await tx.select().from(schema.mediaFiles);
      if (allMedia[0]) {
        await tx
          .update(schema.mediaFiles)
          .set({
            url: legacyUrl("media_center/logo-transparente.png", 0),
            storagePath: "media_center/logo-transparente.png",
            storageBucket: OFFICIAL_FIREBASE_STORAGE_BUCKET,
          })
          .where(eq(schema.mediaFiles.id, allMedia[0].id));
      }
      // Garante um registro de media_files apontando para a mesma imagem PNG do produto (referência duplicada)
      await tx
        .insert(schema.mediaFiles)
        .values({
          legacyFirebaseId: "media_dup_caneca_07b",
          name: "caneca-porcelana-transparente.png",
          url: legacyUrl(keyPaths.productPngAlpha, 0),
          storageBucket: OFFICIAL_FIREBASE_STORAGE_BUCKET,
          storagePath: keyPaths.productPngAlpha,
          format: "image/png",
          sizeBytes: productPngBuf.length,
          origin: "Central de Mídia",
          preservesAlpha: true,
        })
        .onConflictDoNothing();

      // Garante o arquivo privado pf_* e vínculo em order_item_personalizations
      const existingPf = await tx.select().from(schema.personalizationFiles);
      if (existingPf[0]) {
        await tx
          .update(schema.personalizationFiles)
          .set({
            storageBucket: OFFICIAL_FIREBASE_STORAGE_BUCKET,
            storagePath: keyPaths.personalizationPfPng,
          })
          .where(eq(schema.personalizationFiles.id, existingPf[0].id));

        const existingOrderPers = await tx.select().from(schema.orderItemPersonalizations);
        for (const pers of existingOrderPers) {
          if (pers.fileId === existingPf[0].id || pers.fieldType === "image") {
            await tx
              .update(schema.orderItemPersonalizations)
              .set({
                fileId: existingPf[0].id,
                fileUrlSnapshot: legacyUrl(keyPaths.personalizationPfPng, 0),
              })
              .where(eq(schema.orderItemPersonalizations.id, pers.id));
          }
        }
      }

      const allInst = await tx.select().from(schema.institutionalSettings);
      if (allInst[0]) {
        const currentPayload = (allInst[0].settingsPayload || {}) as Record<string, unknown>;
        await tx
          .update(schema.institutionalSettings)
          .set({
            settingsPayload: {
              ...currentPayload,
              logoUrl: legacyUrl("media_center/logo-transparente.png", 0),
              aboutUsPhotoUrl: legacyUrl("sobrenos/atelie-la-pallyra.jpg", 0),
              publicCatalogPdfUrl: legacyUrl(keyPaths.institutionalPdf, 0),
            },
          })
          .where(eq(schema.institutionalSettings.id, allInst[0].id));
      }
    });
  }

  return {
    totalMetadataEntries: metaRecords.length,
    expectedValidObjects: 24,
    expectedDeduplicatedAliases: 1,
    expectedQuarantinedObjects: includeCorrupted ? 4 : 0,
    keyPaths,
    originalBuffersByPath,
  };
}
