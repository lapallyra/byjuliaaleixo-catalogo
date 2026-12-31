import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import QRCode from "qrcode";
import { Customer, Order, SiteSettings } from "@lapallyra/contracts";
import { formatCurrency } from "@lapallyra/domain-rules";
import { formatOrderDateBR, safeFormat, safeFormatISO } from "@lapallyra/domain-rules";
import { openExternalUrl } from "../lib/openExternal";
import { computeOrderItemTotals } from "@lapallyra/domain-rules";
import { OFFICIAL_COMPANY_NAME } from "@lapallyra/brand-tokens";
import { INSTITUTIONAL_PALETTE, sanitizeInstitutionalThemeColor } from "@lapallyra/brand-tokens";
import {
  THERMAL_BOTTOM_FEED_MM,
  THERMAL_CONTENT_WIDTH_MM,
  THERMAL_PAPER_WIDTH_MM,
  THERMAL_PIX_QR_SIZE_MM,
  THERMAL_SIDE_MARGIN_MM,
  THERMAL_VERTICAL_MARGIN_MM,
  computeThermalContinuousHeightMm,
} from "./thermalPrint";
import {
  A6_COL_WIDTHS_MM,
  A6_CONTENT_WIDTH_MM,
  A6_HEIGHT_MM,
  A6_ISOTIPO_SIZE_MM,
  A6_MARGIN_MM,
  A6_WIDTH_MM,
  A6CompanyBrandInfo,
  buildA6OrderRows,
  buildActiveOrdersLabelFilename,
  buildOrderLabelFilename,
  buildOrderQuoteFilename,
  buildOrderThermalFilename,
  collectItemCustomizationLines,
  estimateA6Page1TableBodyLimitMm,
  paginateA6OrderRows,
  resolveA6CompanyBrandInfo,
  resolveOrderCode,
  resolveOrderCreatedDateLabel,
  resolveOrderCustomerDocumentInfo,
  resolveOrderDeliveryInfo,
  resolveOrderFinancials,
  resolveOrderPaymentStatusInfo,
  resolveOrderStatusLabelPT,
  shouldShowStaticPixOnThermalReceipt,
} from "@lapallyra/domain-rules";
import { resolvePublicOrderObservations } from "@lapallyra/domain-rules";

/**
 * Interface para a configuração do relatório genérico
 */
export interface GenericReportConfig {
  title: string;
  columns: string[];
  rows: any[][];
  userName?: string;
  filters?: string;
}

interface LoadedLogoAsset {
  dataUrl: string;
  format: "PNG" | "JPEG";
  aspectRatio: number;
}

interface LoadImageOptions {
  timeoutMs?: number;
  preserveTransparency?: boolean;
  maxDim?: number;
  disableSmoothing?: boolean;
  grayscale?: boolean;
}

interface QuoteFontBundle {
  bodyFamily: string;
  titleFamily: string;
}

const FONT_FILE_CACHE = new Map<string, string | null>();

function arrayBufferToBase64(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function fetchFontAsBase64(filename: string): Promise<string | null> {
  if (FONT_FILE_CACHE.has(filename)) {
    return FONT_FILE_CACHE.get(filename) ?? null;
  }

  let base64: string | null = null;

  try {
    if (typeof window !== "undefined" && typeof fetch === "function") {
      const response = await fetch(`/fonts/${filename}`);
      if (response.ok) {
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength > 0) {
          base64 = arrayBufferToBase64(buffer);
        }
      }
    } else if (typeof process !== "undefined" && process.versions?.node) {
      const fsMod = await import(/* @vite-ignore */ "node:fs/promises");
      const pathMod = await import(/* @vite-ignore */ "node:path");
      const candidates = [
        pathMod.join(process.cwd(), "public", "fonts", filename),
        pathMod.join(process.cwd(), "apps", "admin", "public", "fonts", filename),
        pathMod.join(process.cwd(), "apps", "site", "public", "fonts", filename),
      ];
      for (const candidatePath of candidates) {
        try {
          const data = await fsMod.readFile(candidatePath);
          if (data && data.byteLength > 0) {
            base64 = data.toString("base64");
            break;
          }
        } catch {
          // try next monorepo font candidate
        }
      }
    }
  } catch {
    base64 = null;
  }

  FONT_FILE_CACHE.set(filename, base64);
  return base64;
}

/**
 * Registers Poppins (Regular/Bold) and Mea Culpa TTFs into jsPDF for authentic vector typography.
 * Falls back safely to built-in Helvetica / Times if font assets are unavailable.
 */
async function registerQuoteFonts(doc: jsPDF): Promise<QuoteFontBundle> {
  const [poppinsRegular, poppinsBold, meaCulpaRegular] = await Promise.all([
    fetchFontAsBase64("Poppins-Regular.ttf"),
    fetchFontAsBase64("Poppins-Bold.ttf"),
    fetchFontAsBase64("MeaCulpa-Regular.ttf"),
  ]);

  let bodyFamily = "Helvetica";
  let titleFamily = "Times";

  if (poppinsRegular) {
    try {
      doc.addFileToVFS("Poppins-Regular.ttf", poppinsRegular);
      doc.addFont("Poppins-Regular.ttf", "Poppins", "normal");
      if (poppinsBold) {
        doc.addFileToVFS("Poppins-Bold.ttf", poppinsBold);
        doc.addFont("Poppins-Bold.ttf", "Poppins", "bold");
      } else {
        doc.addFont("Poppins-Regular.ttf", "Poppins", "bold");
      }
      bodyFamily = "Poppins";
    } catch {
      bodyFamily = "Helvetica";
    }
  }

  if (meaCulpaRegular) {
    try {
      doc.addFileToVFS("MeaCulpa-Regular.ttf", meaCulpaRegular);
      doc.addFont("MeaCulpa-Regular.ttf", "MeaCulpa", "normal");
      titleFamily = "MeaCulpa";
    } catch {
      titleFamily = "Times";
    }
  }

  return { bodyFamily, titleFamily };
}

function parseDataUrlImageAsset(dataUrl: string): LoadedLogoAsset | null {
  const match = dataUrl.match(/^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match || typeof Buffer === "undefined") return null;
  try {
    const format: "PNG" | "JPEG" = match[1].toLowerCase() === "png" ? "PNG" : "JPEG";
    const buf = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
    if (format === "PNG" && buf.length >= 24 && buf.toString("ascii", 12, 16) === "IHDR") {
      const w = buf.readUInt32BE(16);
      const h = buf.readUInt32BE(20);
      if (w > 0 && h > 0) {
        return { dataUrl, format, aspectRatio: w / h };
      }
    }
    return { dataUrl, format, aspectRatio: 1 };
  } catch {
    return null;
  }
}

/**
 * Loads an image URL as a canvas PNG/JPEG DataURL safely (never throws, times out cleanly on CORS issues).
 */
async function loadImageAsDataUrl(
  url?: string,
  options: number | LoadImageOptions = 2500
): Promise<LoadedLogoAsset | null> {
  const cleanUrl = String(url || "").trim();
  if (!cleanUrl) return null;

  const opts: LoadImageOptions =
    typeof options === "number" ? { timeoutMs: options } : options;
  const timeoutMs = opts.timeoutMs ?? 2500;
  const preserveTransparency = opts.preserveTransparency ?? false;
  const maxDim = opts.maxDim ?? 360;

  if (typeof window === "undefined" || typeof document === "undefined") {
    if (cleanUrl.startsWith("data:image/")) {
      return parseDataUrlImageAsset(cleanUrl);
    }
    return null;
  }

  return new Promise((resolve) => {
    let settled = false;
    const done = (result: LoadedLogoAsset | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => done(null), timeoutMs);
    const img = new Image();
    if (!cleanUrl.startsWith("data:")) {
      img.crossOrigin = "anonymous";
      img.referrerPolicy = "no-referrer";
    }

    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          done(null);
          return;
        }
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          done(null);
          return;
        }
        if (preserveTransparency) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
        } else {
          ctx.fillStyle = "#FFFFFF";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        if (opts.disableSmoothing) {
          ctx.imageSmoothingEnabled = false;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        if (opts.grayscale) {
          try {
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const d = imgData.data;
            for (let i = 0; i < d.length; i += 4) {
              const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
              const contrasted = Math.max(0, Math.min(255, Math.round((lum - 128) * 1.45 + 128)));
              d[i] = contrasted;
              d[i + 1] = contrasted;
              d[i + 2] = contrasted;
            }
            ctx.putImageData(imgData, 0, 0);
          } catch {
            // Skip grayscale filter if pixel read fails
          }
        }
        const dataUrl = canvas.toDataURL("image/png");
        done({ dataUrl, format: "PNG", aspectRatio: w / h });
      } catch {
        // Canvas tainted by CORS — gracefully fall back without breaking PDF generation
        done(null);
      }
    };

    img.onerror = () => done(null);
    img.src = cleanUrl;
  });
}

/**
 * Generates a generic report PDF in portrait or landscape using jspdf-autotable v5 API.
 */
export const exportGenericReportPDF = (
  config: GenericReportConfig,
  settings?: Partial<SiteSettings>
) => {
  const isLandscape = config.columns.length > 5;
  const doc = new jsPDF({
    orientation: isLandscape ? "landscape" : "portrait",
    unit: "mm",
    format: "a4",
  });

  const primaryColor = sanitizeInstitutionalThemeColor(
    settings?.theme_primary_color,
    INSTITUTIONAL_PALETTE.royalBlue
  );
  const studioName = settings?.store_name || OFFICIAL_COMPANY_NAME;

  const dateStr = safeFormat(new Date(), "dd/MM/yyyy HH:mm");
  const user = config.userName || "Administrador";

  let y = 15;
  doc.setFont("Helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor("#0F2C59");
  doc.text(studioName.toUpperCase(), 15, y);

  y += 7;
  doc.setFont("Helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(primaryColor);
  doc.text(String(config.title || "Relatório").toUpperCase(), 15, y);

  doc.setFont("Helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor("#64748b");

  y += 5.5;
  doc.text(`Gerado em: ${dateStr}`, 15, y);
  doc.text(`Responsável: ${user}`, 15, y + 4.5);
  if (config.filters) {
    doc.text(`Filtros: ${config.filters}`, 15, y + 9);
    y += 9;
  } else {
    y += 4.5;
  }

  y += 6;
  doc.setDrawColor("#cbd5e1");
  doc.setLineWidth(0.35);
  doc.line(15, y, isLandscape ? 282 : 195, y);
  y += 5;

  autoTable(doc, {
    startY: y,
    head: [config.columns],
    body: config.rows,
    theme: "grid",
    headStyles: {
      fillColor: "#0F2C59",
      textColor: "#ffffff",
      fontStyle: "bold",
      halign: "center",
      fontSize: 8.5,
    },
    bodyStyles: {
      textColor: "#1B2537",
      fontSize: 8,
    },
    alternateRowStyles: {
      fillColor: "#f8fafc",
    },
    margin: { left: 15, right: 15, bottom: 18 },
    didDrawPage: () => {
      const pageCount = doc.getNumberOfPages();
      const pageHeight = doc.internal.pageSize.getHeight();
      const pageWidth = doc.internal.pageSize.getWidth();
      doc.setDrawColor("#e2e8f0");
      doc.setLineWidth(0.3);
      doc.line(15, pageHeight - 13, pageWidth - 15, pageHeight - 13);
      doc.setFont("Helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor("#64748b");
      doc.text("Documento gerado eletronicamente.", 15, pageHeight - 8);
      doc.text(`Página ${pageCount}`, pageWidth - 15, pageHeight - 8, { align: "right" });
    },
  });

  const pdfBlob = doc.output("blob");
  const pdfUrl = URL.createObjectURL(pdfBlob);
  openExternalUrl(pdfUrl, `Relatorio_${Date.now()}.pdf`);
  setTimeout(() => URL.revokeObjectURL(pdfUrl), 60_000);
};

function drawSidebarVectorIcon(
  doc: jsPDF,
  kind: "email" | "location" | "whatsapp" | "site",
  cx: number,
  cy: number,
  color: string
) {
  doc.setDrawColor(color);
  doc.setFillColor(color);
  doc.setLineWidth(0.32);

  if (kind === "email") {
    doc.roundedRect(cx - 2.2, cy - 1.5, 4.4, 3.0, 0.35, 0.35, "S");
    doc.line(cx - 2.05, cy - 1.25, cx, cy + 0.25);
    doc.line(cx + 2.05, cy - 1.25, cx, cy + 0.25);
    return;
  }

  if (kind === "location") {
    doc.circle(cx, cy - 0.55, 1.35, "S");
    doc.circle(cx, cy - 0.55, 0.42, "F");
    doc.line(cx - 1.05, cy + 0.25, cx, cy + 1.9);
    doc.line(cx + 1.05, cy + 0.25, cx, cy + 1.9);
    return;
  }

  if (kind === "whatsapp") {
    // Classic clean phone handset silhouette inside subtle frame
    doc.roundedRect(cx - 1.5, cy - 2.0, 3.0, 4.0, 0.55, 0.55, "S");
    doc.line(cx - 0.5, cy - 1.35, cx + 0.5, cy - 1.35);
    doc.circle(cx, cy + 1.35, 0.25, "F");
    return;
  }

  // site (minimal globe)
  doc.circle(cx, cy, 1.8, "S");
  doc.ellipse(cx, cy, 0.85, 1.8, "S");
  doc.line(cx - 1.75, cy, cx + 1.75, cy);
}

function wrapSidebarValue(doc: jsPDF, value: string, maxWidth: number): string[] {
  const clean = value.trim();
  if (!clean) return [];

  // Prefer natural break after '@' for email addresses that exceed sidebar width
  if (clean.includes("@") && doc.getTextWidth(clean) > maxWidth) {
    const atIdx = clean.indexOf("@");
    const left = clean.slice(0, atIdx + 1);
    const right = clean.slice(atIdx + 1);
    const leftLines = wrapSidebarValue(doc, left, maxWidth);
    const rightLines = wrapSidebarValue(doc, right, maxWidth);
    return [...leftLines, ...rightLines];
  }

  if (doc.getTextWidth(clean) <= maxWidth) {
    return [clean];
  }

  const initial = doc.splitTextToSize(clean, maxWidth) as string[];
  const result: string[] = [];

  for (const part of initial) {
    if (doc.getTextWidth(part) <= maxWidth) {
      result.push(part);
      continue;
    }
    const tokens = part.split(/(?<=[@./_-])/);
    let current = "";
    for (const token of tokens) {
      if (!current) {
        current = token;
      } else if (doc.getTextWidth(current + token) <= maxWidth) {
        current += token;
      } else {
        result.push(current);
        current = token;
      }
    }
    if (current) {
      if (doc.getTextWidth(current) <= maxWidth) {
        result.push(current);
      } else {
        let chunk = "";
        for (const ch of current) {
          if (doc.getTextWidth(chunk + ch) <= maxWidth) {
            chunk += ch;
          } else {
            if (chunk) result.push(chunk);
            chunk = ch;
          }
        }
        if (chunk) result.push(chunk);
      }
    }
  }

  return result;
}

function resolveQuoteTermsAndValidity(settings: Partial<SiteSettings>): {
  termsText: string;
  validityLabel: string;
} {
  const s = settings as Record<string, any>;
  const rawTerms =
    s?.quote_footer ||
    s?.templateQuote ||
    s?.receipt_footer ||
    "";
  const termsText = String(rawTerms || "").trim();

  let validityLabel = "";
  const rawValidityDays = s?.quote_validity_days ?? s?.quoteValidityDays;
  const rawValidity = s?.quote_validity ?? s?.quoteValidity;
  if (rawValidity && String(rawValidity).trim()) {
    const valStr = String(rawValidity).trim();
    validityLabel = /validade/i.test(valStr) ? valStr : `Validade do orçamento: ${valStr}`;
  } else if (rawValidityDays !== undefined && rawValidityDays !== null && String(rawValidityDays).trim() !== "") {
    const num = Number(rawValidityDays);
    if (Number.isFinite(num) && num > 0) {
      validityLabel = `Validade do orçamento: ${Math.round(num)} ${Math.round(num) === 1 ? "dia" : "dias"}`;
    }
  }

  return { termsText, validityLabel };
}

/**
 * Core commercial A4 quote PDF builder ("Orçamento" — editorial layout, 210 × 297 mm, white background).
 * Uses authentic Poppins (body) and Mea Culpa (title), Royal Blue #0F2C59 & Gold #D4AF37 palette,
 * left editorial sidebar with transparent isotipo PNG + real configured contacts, centered PNG logo,
 * 4-column table with automatic multi-page continuation, official persisted totals, and dynamic terms.
 */
export const buildOrderQuotePDF = async (
  order: Order,
  settings: Partial<SiteSettings> = {},
  linkedCustomer?: Partial<Customer> | null
): Promise<{ doc: jsPDF; blob: Blob; filename: string }> => {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 297mm

  // Editorial geometry
  const railX = 6;
  const railW = 38;
  const railCenterX = railX + railW / 2; // 25mm
  const sidebarTextMaxW = 44; // centered on x=25mm (x=3..47mm)
  const mainLeft = 58;
  const mainRight = pageWidth - 12; // 198mm
  const mainWidth = mainRight - mainLeft; // 140mm
  const mainCenterX = mainLeft + mainWidth / 2; // 128mm

  // Palette
  const navy = "#0F2C59";
  const gold = "#D4AF37";
  const goldText = "#A88334";
  const creamFill = "#F3ECDF";
  const textDark = "#1B2537";
  const textMuted = "#526075";
  const borderLight = "#E2D9C8";
  const discountColor = "#9F1239";

  // Load fonts + brand assets in parallel
  const s = settings as Record<string, any>;
  const logoUrl = String(settings.store_logo || settings.logoUrl || "").trim();
  const isotipoUrl = String(settings.store_isotipo || "").trim();

  const [fonts, logoAsset, isotipoAsset] = await Promise.all([
    registerQuoteFonts(doc),
    loadImageAsDataUrl(logoUrl, { preserveTransparency: true, maxDim: 720, timeoutMs: 3000 }),
    loadImageAsDataUrl(isotipoUrl, { preserveTransparency: true, maxDim: 480, timeoutMs: 3000 }),
  ]);

  const bodyFont = fonts.bodyFamily;
  const titleFont = fonts.titleFamily;

  const storeName = String(settings.store_name || OFFICIAL_COMPANY_NAME).trim();
  const storeCnpj = String(settings.store_cnpj || "").trim();
  const storeEmail = String(s?.store_email || s?.email || "").trim();
  const storeCityState = [settings.store_city, settings.store_state]
    .map((v) => String(v || "").trim())
    .filter(Boolean)
    .join(" / ");
  const storeWhatsapp = String(
    s?.whatsapp_number || settings.store_contact || s?.store_whatsapp || s?.store_phone || ""
  ).trim();
  const storeSite = String(
    s?.store_site || s?.store_website || s?.site_url || s?.website || ""
  ).trim();

  const orderCode = resolveOrderCode(order);
  const now = new Date();
  const emittedDateLabel = safeFormat(now, "dd/MM/yyyy");
  const emittedTimeLabel = safeFormat(now, "HH:mm");
  const financials = resolveOrderFinancials(order);
  const deliveryInfo = resolveOrderDeliveryInfo(order);
  const safeItems = Array.isArray(order?.items) ? order.items : [];
  const { termsText, validityLabel } = resolveQuoteTermsAndValidity(settings);

  // Helper: Draw Royal Blue top rounded block + isotipo (page 1)
  const drawPage1Sidebar = () => {
    const blockH = 52;
    const radius = 13;
    doc.setFillColor(navy);
    doc.rect(railX, 0, railW, blockH - radius, "F");
    doc.roundedRect(railX, blockH - radius * 2, railW, radius * 2, radius, radius, "F");

    if (isotipoAsset) {
      try {
        const maxIsoW = 24;
        const maxIsoH = 26;
        let iw = maxIsoW;
        let ih = iw / (isotipoAsset.aspectRatio || 1);
        if (ih > maxIsoH) {
          ih = maxIsoH;
          iw = ih * (isotipoAsset.aspectRatio || 1);
        }
        doc.addImage(
          isotipoAsset.dataUrl,
          isotipoAsset.format,
          railCenterX - iw / 2,
          blockH / 2 - ih / 2 - 1,
          iw,
          ih
        );
      } catch {
        // Silent fallback: keep clean Royal Blue block
      }
    } else {
      // Minimal subtle gold geometric ornament when no isotipo PNG is registered
      doc.setDrawColor(gold);
      doc.setLineWidth(0.5);
      const cy = blockH / 2 - 1;
      doc.line(railCenterX, cy - 5, railCenterX + 5, cy);
      doc.line(railCenterX + 5, cy, railCenterX, cy + 5);
      doc.line(railCenterX, cy + 5, railCenterX - 5, cy);
      doc.line(railCenterX - 5, cy, railCenterX, cy - 5);
    }

    // Contact entries below Royal Blue block (real configured values only)
    const contacts: Array<{ kind: "email" | "location" | "whatsapp" | "site"; value: string }> = [];
    if (storeEmail) contacts.push({ kind: "email", value: storeEmail });
    if (storeCityState) contacts.push({ kind: "location", value: storeCityState });
    if (storeWhatsapp) contacts.push({ kind: "whatsapp", value: storeWhatsapp });
    if (storeSite) contacts.push({ kind: "site", value: storeSite });

    let sy = blockH + 11;
    doc.setFont(bodyFont, "normal");
    doc.setFontSize(9);
    doc.setTextColor(textMuted);

    for (const entry of contacts) {
      drawSidebarVectorIcon(doc, entry.kind, railCenterX, sy, goldText);
      sy += 5.4;
      const wrapped = wrapSidebarValue(doc, entry.value, sidebarTextMaxW);
      for (const line of wrapped) {
        doc.text(line, railCenterX, sy, { align: "center" });
        sy += 3.9;
      }
      sy += 5.8;
    }

    // Decorative vertical gold line extending cleanly toward the bottom
    const lineStartY = Math.max(sy + 2, blockH + 12);
    const lineEndY = pageHeight - 16;
    if (lineEndY - lineStartY > 10) {
      doc.setDrawColor(gold);
      doc.setFillColor(gold);
      doc.setLineWidth(0.35);
      doc.circle(railCenterX, lineStartY, 0.85, "F");
      doc.line(railCenterX, lineStartY, railCenterX, lineEndY);
      doc.circle(railCenterX, lineEndY, 0.85, "F");
    }
  };

  // Helper: Draw slim matching sidebar rail on continuation pages
  const drawContinuationSidebar = () => {
    const stubH = 14;
    const radius = 7;
    doc.setFillColor(navy);
    doc.rect(railX, 0, railW, stubH - radius, "F");
    doc.roundedRect(railX, stubH - radius * 2, railW, radius * 2, radius, radius, "F");

    const lineStartY = stubH + 8;
    const lineEndY = pageHeight - 16;
    doc.setDrawColor(gold);
    doc.setFillColor(gold);
    doc.setLineWidth(0.35);
    doc.circle(railCenterX, lineStartY, 0.8, "F");
    doc.line(railCenterX, lineStartY, railCenterX, lineEndY);
    doc.circle(railCenterX, lineEndY, 0.8, "F");
  };

  // Paint page 1 sidebar
  drawPage1Sidebar();

  // =========================================================================
  // 1. TOPO DA ÁREA PRINCIPAL: LOGOTIPO PNG + CNPJ
  // =========================================================================
  let y = 12;
  if (logoAsset) {
    try {
      const maxLogoW = 86;
      const maxLogoH = 24;
      let lw = maxLogoW;
      let lh = lw / (logoAsset.aspectRatio || 1);
      if (lh > maxLogoH) {
        lh = maxLogoH;
        lw = lh * (logoAsset.aspectRatio || 1);
      }
      doc.addImage(
        logoAsset.dataUrl,
        logoAsset.format,
        mainCenterX - lw / 2,
        y,
        lw,
        lh
      );
      y += lh + 4.5;
    } catch {
      doc.setFont(bodyFont, "bold");
      doc.setFontSize(14);
      doc.setTextColor(navy);
      doc.text(storeName, mainCenterX, y + 9, { align: "center" });
      y += 14;
    }
  } else {
    doc.setFont(bodyFont, "bold");
    doc.setFontSize(15);
    doc.setTextColor(navy);
    const storeLines = doc.splitTextToSize(storeName, mainWidth - 8);
    doc.text(storeLines.slice(0, 2), mainCenterX, y + 8, { align: "center" });
    y += Math.min(storeLines.length, 2) * 6.5 + 4;
  }

  if (storeCnpj) {
    doc.setFont(bodyFont, "normal");
    doc.setFontSize(9);
    doc.setTextColor(textMuted);
    doc.text(`CNPJ: ${storeCnpj}`, mainCenterX, y, { align: "center" });
    y += 4.5;
  }

  // Thin horizontal gold divider
  y += 1.5;
  doc.setDrawColor(gold);
  doc.setLineWidth(0.35);
  doc.line(mainLeft, y, mainRight, y);
  y += 6.5;

  // =========================================================================
  // 2. DADOS DO PEDIDO (editorial limpo — sem cards do painel admin)
  // =========================================================================
  const clientDoc = resolveOrderCustomerDocumentInfo(order, linkedCustomer);
  const clientAddress = deliveryInfo.isPickup
    ? "Retirada no ateliê"
    : String(deliveryInfo.addressLine || "").trim();

  const detailLeftMaxW = 94;
  const drawLabeledRow = (label: string, value: string, startY: number): number => {
    doc.setFont(bodyFont, "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(navy);
    const labelText = `${label}: `;
    const labelW = doc.getTextWidth(labelText);
    doc.text(labelText, mainLeft, startY);

    doc.setFont(bodyFont, "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(textDark);
    const valueLines = doc.splitTextToSize(value, Math.max(24, detailLeftMaxW - labelW)) as string[];
    valueLines.forEach((line, i) => {
      doc.text(line, mainLeft + labelW, startY + i * 4.4);
    });
    return startY + Math.max(1, valueLines.length) * 4.4 + 1.0;
  };

  // Right-aligned Pedido badge (clean typography, no heavy box)
  const metaStartY = y;
  doc.setFont(bodyFont, "bold");
  doc.setFontSize(9);
  doc.setTextColor(goldText);
  doc.text("PEDIDO", mainRight, metaStartY, { align: "right" });
  doc.setFont(bodyFont, "bold");
  doc.setFontSize(12);
  doc.setTextColor(navy);
  doc.text(`#${orderCode}`, mainRight, metaStartY + 5.2, { align: "right" });

  if (deliveryInfo.forecastLabel && deliveryInfo.forecastLabel !== "A combinar") {
    doc.setFont(bodyFont, "normal");
    doc.setFontSize(9);
    doc.setTextColor(textMuted);
    doc.text(
      `${deliveryInfo.isPickup ? "Retirada" : "Prazo"}: ${deliveryInfo.forecastLabel}`,
      mainRight,
      metaStartY + 10.2,
      { align: "right" }
    );
  }

  // Left-aligned customer fields
  if (clientDoc.isPJ) {
    if (clientDoc.legalName) {
      y = drawLabeledRow("Razão social", clientDoc.legalName, y);
    }
    if (clientDoc.tradeName) {
      y = drawLabeledRow("Fantasia / Depto", clientDoc.tradeName, y);
    }
    if (!clientDoc.legalName && !clientDoc.tradeName) {
      y = drawLabeledRow("Cliente", clientDoc.displayName, y);
    }
    if (clientDoc.formattedCnpj) {
      y = drawLabeledRow("CNPJ", clientDoc.formattedCnpj, y);
    }
    if (clientDoc.responsibleName) {
      y = drawLabeledRow("Responsável", clientDoc.responsibleName, y);
    }
    if (clientDoc.contact) {
      y = drawLabeledRow("Contato", clientDoc.contact, y);
    }
  } else {
    y = drawLabeledRow("Cliente", clientDoc.displayName, y);
    if (clientDoc.contact) {
      y = drawLabeledRow("Contato", clientDoc.contact, y);
    }
  }
  if (clientAddress) {
    y = drawLabeledRow("Endereço", clientAddress, y);
  }
  const minMetaBottom =
    deliveryInfo.forecastLabel && deliveryInfo.forecastLabel !== "A combinar"
      ? metaStartY + 13
      : metaStartY + 9;
  y = Math.max(y, minMetaBottom);

  // =========================================================================
  // 3. TÍTULO PRINCIPAL "Orçamento" EM MEA CULPA
  // =========================================================================
  y += 14.5;
  doc.setFont(titleFont, "normal");
  doc.setFontSize(titleFont === "MeaCulpa" ? 46 : 30);
  doc.setTextColor(navy);
  doc.text("Orçamento", mainCenterX, y, { align: "center" });
  y += 8.5;

  // =========================================================================
  // 4. FAIXA "Produtos e Serviços" (#0F2C59 + #D4AF37)
  // =========================================================================
  const bandH = 9.5;
  doc.setFillColor(navy);
  doc.roundedRect(mainLeft, y, mainWidth, bandH, 1.2, 1.2, "F");
  doc.setFont(bodyFont, "bold");
  doc.setFontSize(12);
  doc.setTextColor(gold);
  doc.text("Produtos e Serviços", mainCenterX, y + 6.5, { align: "center" });
  y += bandH + 1.5;

  // =========================================================================
  // 5. TABELA 4 COLUNAS (DESCRIÇÃO | QTD | VLR. UNIT. | SUBTOTAL)
  // =========================================================================
  type QuoteItemBlock = {
    titleLines: string[];
    detailLines: string[];
    qty: string;
    unitPrice: string;
    subtotal: string;
  };
  const descColW = 78;
  const qtyColW = 13;
  const unitColW = 24;
  const subtotalColW = 25; // sum = 140mm
  const cellPadX = 2.2;
  const itemTextW = descColW - cellPadX * 2;
  const detailTextW = mainWidth - 7.2;

  const itemBlocks: QuoteItemBlock[] = [];
  let maxSingleItemLines = 0;

  if (safeItems.length === 0) {
    itemBlocks.push({
      titleLines: ["Nenhum item registrado neste pedido."],
      detailLines: [],
      qty: "0",
      unitPrice: formatCurrency(0),
      subtotal: formatCurrency(0),
    });
  } else {
    safeItems.forEach((item: any) => {
      const totals = computeOrderItemTotals(item);
      const prodName = String(
        item?.product_name || item?.title || item?.name || "Produto personalizado"
      ).trim();
      const details = collectItemCustomizationLines(item);

      const rawDetailLines: string[] = [];
      for (const vLine of details.variationLines) {
        rawDetailLines.push(`• ${vLine}`);
      }
      if (details.addonLines.length > 0) {
        rawDetailLines.push("Adicionais:");
        for (const ad of details.addonLines) {
          rawDetailLines.push(`  + ${ad.label} (${formatCurrency(ad.value)})`);
        }
      }
      if (details.personalizationList.length > 0) {
        rawDetailLines.push(`Personalizações (${details.personalizationList.length}):`);
        details.personalizationList.forEach((entry, pIdx) => {
          rawDetailLines.push(`  ${pIdx + 1}. ${entry}`);
        });
      }

      doc.setFont(bodyFont, "bold");
      doc.setFontSize(10);
      const titleLines = doc.splitTextToSize(prodName, itemTextW) as string[];

      doc.setFont(bodyFont, "normal");
      doc.setFontSize(9);
      const detailLines = rawDetailLines.flatMap(
        (line) => doc.splitTextToSize(line, detailTextW) as string[]
      );

      maxSingleItemLines = Math.max(maxSingleItemLines, titleLines.length + detailLines.length);

      itemBlocks.push({
        titleLines,
        detailLines,
        qty: String(totals.itemQty),
        unitPrice: formatCurrency(totals.baseUnitPrice),
        subtotal: formatCurrency(totals.totalItem),
      });
    });
  }

  // Keep every item atomic on a page unless a single item has > 30 lines (prevents orphaned titles)
  const useAtomicRows = maxSingleItemLines <= 30;
  const bodyRows: any[] = [];
  const rowMetas: Array<{ kind: "empty" | "atomic" | "title" | "details"; block?: QuoteItemBlock }> = [];

  if (safeItems.length === 0) {
    bodyRows.push(["Nenhum item registrado neste pedido.", "0", formatCurrency(0), formatCurrency(0)]);
    rowMetas.push({ kind: "empty" });
  } else if (useAtomicRows) {
    // 1 table row per item — impossible to orphan title or split short personalizations!
    for (const block of itemBlocks) {
      const placeholderLines = [
        ...block.titleLines.map(() => " "),
        ...(block.detailLines.length > 0 ? [""] : []),
        ...block.detailLines.map(() => " "),
      ];
      bodyRows.push([
        placeholderLines.join("\n"),
        block.qty,
        block.unitPrice,
        block.subtotal,
      ]);
      rowMetas.push({ kind: "atomic", block });
    }
  } else {
    // Fallback for giant personalization lists (> 30 lines): split safely across pages
    for (const block of itemBlocks) {
      bodyRows.push([
        block.titleLines.join("\n"),
        block.qty,
        block.unitPrice,
        block.subtotal,
      ]);
      rowMetas.push({ kind: "title", block });
      if (block.detailLines.length > 0) {
        bodyRows.push([{ content: block.detailLines.join("\n"), colSpan: 4 }]);
        rowMetas.push({ kind: "details", block });
      }
    }
  }

  const titleLineStep = 4.2;
  const detailLineStep = 3.85;

  autoTable(doc, {
    startY: y,
    head: [["DESCRIÇÃO", "QTD", "VLR. UNIT.", "SUBTOTAL"]],
    body: bodyRows,
    theme: "plain",
    showHead: "everyPage",
    rowPageBreak: useAtomicRows ? "avoid" : "auto",
    margin: { left: mainLeft, right: 12, top: 18, bottom: 20 },
    styles: {
      font: bodyFont,
      fontSize: 9.5,
      textColor: [27, 37, 55],
      cellPadding: { top: 2.8, right: cellPadX, bottom: 2.8, left: cellPadX },
      valign: "top",
      overflow: "linebreak",
    },
    headStyles: {
      font: bodyFont,
      fillColor: [243, 236, 223],
      textColor: [15, 44, 89],
      fontStyle: "bold",
      fontSize: 9,
      cellPadding: { top: 2.8, right: cellPadX, bottom: 2.8, left: cellPadX },
      halign: "left",
      lineColor: [212, 175, 55],
      lineWidth: { bottom: 0.45, top: 0, left: 0, right: 0 },
    },
    columnStyles: {
      0: { cellWidth: descColW, halign: "left" },
      1: { cellWidth: qtyColW, halign: "center" },
      2: { cellWidth: unitColW, halign: "right" },
      3: { cellWidth: subtotalColW, halign: "right" },
    },
    didParseCell: (data) => {
      if (data.section === "head") {
        if (data.column.index === 1) data.cell.styles.halign = "center";
        if (data.column.index === 2 || data.column.index === 3) data.cell.styles.halign = "right";
        return;
      }

      if (data.section === "body") {
        const meta = rowMetas[data.row.index];
        if (!meta) return;

        if (meta.kind === "atomic" && meta.block) {
          const totalH =
            2.8 +
            meta.block.titleLines.length * titleLineStep +
            (meta.block.detailLines.length > 0
              ? 1.4 + meta.block.detailLines.length * detailLineStep
              : 0) +
            3.0;
          data.cell.styles.minCellHeight = totalH;
          data.cell.styles.fontStyle = "bold";
          data.cell.styles.fontSize = 10;
          data.cell.styles.textColor =
            data.column.index === 0 || data.column.index === 3 ? [15, 44, 89] : [27, 37, 55];
          data.cell.styles.lineColor = [226, 217, 200];
          data.cell.styles.lineWidth = { bottom: 0.3, top: 0, left: 0, right: 0 };
        } else if (meta.kind === "title" && meta.block) {
          data.cell.styles.fontStyle = "bold";
          data.cell.styles.fontSize = 10;
          data.cell.styles.textColor =
            data.column.index === 0 || data.column.index === 3 ? [15, 44, 89] : [27, 37, 55];
          data.cell.styles.cellPadding = {
            top: 3.0,
            right: cellPadX,
            bottom: meta.block.detailLines.length > 0 ? 1.0 : 3.0,
            left: cellPadX,
          };
          if (meta.block.detailLines.length === 0) {
            data.cell.styles.lineColor = [226, 217, 200];
            data.cell.styles.lineWidth = { bottom: 0.3, top: 0, left: 0, right: 0 };
          }
        } else if (meta.kind === "details") {
          data.cell.styles.fontStyle = "normal";
          data.cell.styles.fontSize = 9;
          data.cell.styles.textColor = [71, 85, 105];
          data.cell.styles.cellPadding = {
            top: 0.4,
            right: cellPadX,
            bottom: 3.2,
            left: 5.0,
          };
          data.cell.styles.lineColor = [226, 217, 200];
          data.cell.styles.lineWidth = { bottom: 0.3, top: 0, left: 0, right: 0 };
        } else if (meta.kind === "empty") {
          data.cell.styles.textColor = [100, 116, 139];
          data.cell.styles.fontSize = 9.5;
          data.cell.styles.lineColor = [226, 217, 200];
          data.cell.styles.lineWidth = { bottom: 0.3, top: 0, left: 0, right: 0 };
        }
      }
    },
    willDrawCell: (data) => {
      if (data.section === "body") {
        const meta = rowMetas[data.row.index];
        if (meta?.kind === "atomic" && data.column.index === 0) {
          // Suppress autoTable placeholder text so we draw crisp title + indented full-width details
          data.cell.text = [];
        }
      }
    },
    didDrawCell: (data) => {
      if (data.section === "body") {
        const meta = rowMetas[data.row.index];
        if (meta?.kind === "atomic" && meta.block && data.column.index === 0) {
          let ty = data.cell.y + 6.1;
          doc.setFont(bodyFont, "bold");
          doc.setFontSize(10);
          doc.setTextColor(navy);
          for (const line of meta.block.titleLines) {
            doc.text(line, data.cell.x + cellPadX, ty);
            ty += titleLineStep;
          }
          if (meta.block.detailLines.length > 0) {
            ty += 0.9;
            doc.setFont(bodyFont, "normal");
            doc.setFontSize(9);
            doc.setTextColor("#475569");
            for (const line of meta.block.detailLines) {
              doc.text(line, data.cell.x + 5.0, ty);
              ty += detailLineStep;
            }
          }
        }
      }
    },
    didDrawPage: (data) => {
      if (data.pageNumber > 1) {
        drawContinuationSidebar();
      }
    },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 20) + 4;

  // Order-level client-facing customization block (only if populated; NEVER internal notes)
  const orderCustomParts: string[] = [];
  if (order.customizationName) orderCustomParts.push(`Nome: ${String(order.customizationName).trim()}`);
  if ((order as any).customizationAge) orderCustomParts.push(`Idade: ${String((order as any).customizationAge).trim()}`);
  if (order.customizationTheme) orderCustomParts.push(`Tema: ${String(order.customizationTheme).trim()}`);
  if (order.customizationColors) orderCustomParts.push(`Cores: ${String(order.customizationColors).trim()}`);
  if (order.customizationEventDate) {
    orderCustomParts.push(
      `Data do evento: ${formatOrderDateBR(order.customizationEventDate) || String(order.customizationEventDate).trim()}`
    );
  }
  if (order.customizationArtText) orderCustomParts.push(`Texto da arte: ${String(order.customizationArtText).trim()}`);
  if (order.customizationNotes) orderCustomParts.push(`Detalhes: ${String(order.customizationNotes).trim()}`);

  if (orderCustomParts.length > 0) {
    doc.setFont(bodyFont, "normal");
    doc.setFontSize(9);
    const customWrapped = doc.splitTextToSize(orderCustomParts.join("  •  "), mainWidth - 8) as string[];
    const customH = 9.5 + customWrapped.length * 4.2;
    if (y + customH > pageHeight - 24) {
      doc.addPage();
      drawContinuationSidebar();
      y = 18;
    }
    doc.setFillColor(252, 249, 243);
    doc.setDrawColor(gold);
    doc.setLineWidth(0.3);
    doc.rect(mainLeft, y, mainWidth, customH, "FD");
    doc.setFont(bodyFont, "bold");
    doc.setFontSize(9);
    doc.setTextColor(navy);
    doc.text("Personalização do Pedido", mainLeft + 4, y + 5.2);
    doc.setFont(bodyFont, "normal");
    doc.setFontSize(9);
    doc.setTextColor(textDark);
    doc.text(customWrapped, mainLeft + 4, y + 9.8);
    y += customH + 5;
  }

  // =========================================================================
  // 6. RESUMO FINANCEIRO (exclusivamente valores oficiais persistidos)
  // =========================================================================
  const summaryRows: Array<{ label: string; value: string; color?: string }> = [
    { label: "Subtotal", value: formatCurrency(financials.subtotal) },
  ];
  if (financials.discount > 0) {
    summaryRows.push({
      label: "Desconto",
      value: `-${formatCurrency(financials.discount)}`,
      color: discountColor,
    });
  }
  summaryRows.push({
    label: financials.isPickup ? "Taxa de retirada" : "Frete / Entrega",
    value: formatCurrency(financials.isPickup ? financials.pickupFee : financials.shipping),
  });

  const summaryRowH = 6.2;
  const totalBarH = 10.5;
  const summaryBlockH = summaryRows.length * summaryRowH + totalBarH + 3.5;

  // Measure Terms & Conditions height ahead so summary + terms stay balanced
  doc.setFont(bodyFont, "normal");
  doc.setFontSize(9);
  const termsWrapped = termsText
    ? (doc.splitTextToSize(termsText, mainWidth) as string[])
    : [];
  const metaTermsCount = 3 + (validityLabel ? 1 : 0);
  const termsBlockH =
    10 + // top rule + heading
    (termsWrapped.length > 0 ? termsWrapped.length * 4.1 + 2.5 : 0) +
    metaTermsCount * 4.4 +
    4;

  const usableBottomY = pageHeight - 16;

  if (y + summaryBlockH + 8 > usableBottomY) {
    doc.addPage();
    drawContinuationSidebar();
    y = 20;
  }

  const summaryW = 78;
  const summaryX = mainRight - summaryW;

  doc.setDrawColor(borderLight);
  doc.setLineWidth(0.3);
  let sy = y + 2;
  for (const row of summaryRows) {
    doc.setFont(bodyFont, "normal");
    doc.setFontSize(10);
    doc.setTextColor(row.color || textMuted);
    doc.text(row.label, summaryX + 2, sy + 3.5);
    doc.setFont(bodyFont, "bold");
    doc.setTextColor(row.color || textDark);
    doc.text(row.value, mainRight - 2, sy + 3.5, { align: "right" });
    sy += summaryRowH;
  }

  sy += 1.5;
  doc.setFillColor(navy);
  doc.roundedRect(summaryX, sy, summaryW, totalBarH, 1.2, 1.2, "F");
  doc.setFont(bodyFont, "bold");
  doc.setFontSize(10.5);
  doc.setTextColor("#FFFFFF");
  doc.text("VALOR TOTAL", summaryX + 4, sy + 6.9);
  doc.setFontSize(12);
  doc.setTextColor(gold);
  doc.text(formatCurrency(financials.total), mainRight - 4, sy + 7.1, { align: "right" });

  y = sy + totalBarH + 8;

  // =========================================================================
  // 7. RODAPÉ — TERMOS E CONDIÇÕES (dinâmico, sem inventar cláusulas)
  // =========================================================================
  if (y + termsBlockH > usableBottomY) {
    doc.addPage();
    drawContinuationSidebar();
    y = 20;
  } else {
    // Anchor gently toward the bottom of the page for balanced editorial whitespace
    const anchoredY = usableBottomY - termsBlockH;
    if (anchoredY > y) {
      y = anchoredY;
    }
  }

  doc.setDrawColor(gold);
  doc.setLineWidth(0.35);
  doc.line(mainLeft, y, mainRight, y);
  y += 6;

  doc.setFont(bodyFont, "bold");
  doc.setFontSize(11);
  doc.setTextColor(navy);
  doc.text("TERMOS E CONDIÇÕES", mainLeft, y);
  y += 5;

  doc.setFont(bodyFont, "normal");
  doc.setFontSize(9);
  doc.setTextColor(textMuted);

  if (termsWrapped.length > 0) {
    for (const line of termsWrapped) {
      doc.text(line, mainLeft, y);
      y += 4.1;
    }
    y += 2;
  }

  if (validityLabel) {
    doc.setFont(bodyFont, "normal");
    doc.setFontSize(9);
    doc.setTextColor(textDark);
    doc.text(validityLabel, mainLeft, y);
    y += 4.4;
  }

  doc.setFont(bodyFont, "normal");
  doc.setFontSize(9);
  doc.setTextColor(textMuted);
  doc.text(`Data de emissão: ${emittedDateLabel}`, mainLeft, y);
  y += 4.4;
  doc.text(`Horário de emissão: ${emittedTimeLabel}`, mainLeft, y);
  y += 4.4;

  doc.setFont(bodyFont, "bold");
  doc.setFontSize(9);
  doc.setTextColor(navy);
  doc.text("Documento sem valor fiscal.", mainLeft, y);

  // =========================================================================
  // 8. NUMERAÇÃO DE PÁGINAS EM TODAS AS PÁGINAS
  // =========================================================================
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont(bodyFont, "normal");
    doc.setFontSize(9);
    doc.setTextColor("#64748B");
    doc.text(`Página ${p} de ${totalPages}`, mainRight, pageHeight - 8, { align: "right" });
  }

  const blob = doc.output("blob");
  const filename = buildOrderQuoteFilename(order);
  return { doc, blob, filename };
};

/**
 * Generates and downloads the A4 commercial quote PDF cleanly once (no duplicate popup/save bug).
 */
export const exportOrderReceiptPDF = async (
  order: Order,
  settings: Partial<SiteSettings> = {},
  linkedCustomer?: Partial<Customer> | null
): Promise<{ blob: Blob; filename: string }> => {
  const { blob, filename } = await buildOrderQuotePDF(order, settings, linkedCustomer);
  if (typeof document !== "undefined") {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return { blob, filename };
};

/**
 * Opens the A4 commercial quote PDF in a new browser tab for full-screen preview / native printing.
 */
export const previewOrderQuotePDF = async (
  order: Order,
  settings: Partial<SiteSettings> = {},
  linkedCustomer?: Partial<Customer> | null
): Promise<string> => {
  const { blob, filename } = await buildOrderQuotePDF(order, settings, linkedCustomer);
  const url = URL.createObjectURL(blob);
  openExternalUrl(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
  return url;
};

export interface ThermalReceiptPDFOptions {
  copies?: 1 | 2;
  pixQrCode?: string | null;
  pixQrDataUrl?: string | null;
  pixAmount?: number | null;
  pixExpiresAt?: string | null;
  pixSource?: "individual" | "static" | null;
  linkedCustomer?: Partial<Customer> | null;
}

const sanitizeThermalPdfText = (value: unknown): string =>
  String(value ?? "")
    .replace(/\u00A0/g, " ")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/\u00D7/g, "x")
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA1-\xFF\u2013\u2014\u2022]/g, "")
    .replace(/\r\n?/g, "\n");

/**
 * Generates a pure black-on-white 58 mm continuous-roll thermal non-fiscal receipt PDF
 * with dynamic height matching the exact rendered content (zero forced page breaks).
 * Outer margin: 0 mm | Side margins: 5 mm (48 mm useful width) | Top/Bottom padding: 4 mm + 6 mm cut feed | Scale: 100%.
 * Typography: Helvetica (Arial equivalent) — body 10pt, titles 12pt bold, total 14pt bold, secondary >= 9pt.
 * QR Code: Rendered ONLY for a valid registered static PIX PNG (never tracking URLs or MP charges) on eligible orders with pending balance > 0.01.
 */
export const buildOrderThermalReceiptPDF = async (
  order: Order,
  settings: Partial<SiteSettings> = {},
  options: ThermalReceiptPDFOptions = {}
): Promise<{ doc: jsPDF; blob: Blob; filename: string; pageCount: number; heightMm: number }> => {
  const pageWidth = THERMAL_PAPER_WIDTH_MM; // 58 mm
  const sideMargin = THERMAL_SIDE_MARGIN_MM; // 5 mm left & right
  const vertMargin = THERMAL_VERTICAL_MARGIN_MM; // 4 mm top & bottom
  const contentX = sideMargin;
  const contentRight = pageWidth - sideMargin; // 53 mm
  const contentWidth = THERMAL_CONTENT_WIDTH_MM; // 48 mm useful width
  const topY = vertMargin;
  const centerX = pageWidth / 2;

  const copies: 1 | 2 = options.copies === 2 ? 2 : 1;
  const storeName = sanitizeThermalPdfText(settings.store_name || OFFICIAL_COMPANY_NAME).trim();
  const storeCnpj = sanitizeThermalPdfText(settings.store_cnpj || "").trim();
  const storePhone = sanitizeThermalPdfText(
    (settings as any)?.whatsapp_number ||
      settings.store_contact ||
      (settings as any)?.store_phone ||
      (settings as any)?.store_whatsapp ||
      ""
  ).trim();
  const storeLogoUrl = String(settings.store_logo || settings.logoUrl || "").trim();
  const orderCode = sanitizeThermalPdfText(resolveOrderCode(order));
  const createdDateLabel = sanitizeThermalPdfText(resolveOrderCreatedDateLabel(order, true));
  const paymentInfo = resolveOrderPaymentStatusInfo(order);
  const deliveryInfo = resolveOrderDeliveryInfo(order);
  const financials = resolveOrderFinancials(order);
  const thermalClientDoc = resolveOrderCustomerDocumentInfo(order, options.linkedCustomer);
  const safeItems = Array.isArray(order?.items) ? order.items : [];
  const customizationAge = sanitizeThermalPdfText((order as any)?.customizationAge || "").trim();
  const hasOrderCustomizations = Boolean(
    order?.customizationName ||
      customizationAge ||
      order?.customizationTheme ||
      order?.customizationColors ||
      order?.customizationArtText ||
      order?.customizationEventDate ||
      order?.customizationNotes
  );
  const obsText = resolvePublicOrderObservations(order);
  const footerText = sanitizeThermalPdfText(
    settings.receipt_footer || "Obrigado pela preferência!"
  ).trim();
  const money = (value: number) => sanitizeThermalPdfText(formatCurrency(value));

  // Prefer valid individual Mercado Pago PIX QR Code (with validity timestamp);
  // keep registered static PIX PNG strictly as manual fallback when configured.
  const candidateIndividualEmv = String(options.pixQrCode || order?.mpPixQrCode || "").trim();
  const candidateExpiresAt = String(options.pixExpiresAt || order?.mpPixExpiresAt || "").trim();
  const isIndividualEmvShape = candidateIndividualEmv.startsWith("000201") && candidateIndividualEmv.length >= 40;
  const isIndividualUnexpired =
    !candidateExpiresAt ||
    (Number.isFinite(Date.parse(candidateExpiresAt)) && Date.parse(candidateExpiresAt) > Date.now() + 60 * 1000);
  const canUseIndividualPix =
    financials.remainingAmount > 0.01 &&
    paymentInfo.tone !== "paid" &&
    String(order?.status || "").toLowerCase() !== "cancelled" &&
    String(order?.status || "").toLowerCase() !== "quote" &&
    isIndividualEmvShape &&
    isIndividualUnexpired &&
    (options.pixSource === "individual" ||
      String(order?.mpPixStatus || "").toLowerCase() === "pending" ||
      Boolean(options.pixQrCode));

  const staticPixEligibility = shouldShowStaticPixOnThermalReceipt(order, settings);

  const loadIndividualPixAsset = async (): Promise<LoadedLogoAsset | null> => {
    if (!canUseIndividualPix) return null;
    if (options.pixQrDataUrl && options.pixQrDataUrl.startsWith("data:image/png;base64,")) {
      return parseDataUrlImageAsset(options.pixQrDataUrl);
    }
    try {
      const generatedDataUrl = await QRCode.toDataURL(candidateIndividualEmv, {
        width: 360,
        margin: 1,
        errorCorrectionLevel: "M",
        color: { dark: "#000000", light: "#FFFFFF" },
      });
      return parseDataUrlImageAsset(generatedDataUrl);
    } catch {
      return null;
    }
  };

  const [logoAsset, individualPixAsset, staticPixAsset] = await Promise.all([
    storeLogoUrl
      ? loadImageAsDataUrl(storeLogoUrl, {
          timeoutMs: 2500,
          preserveTransparency: false,
          maxDim: 480,
          grayscale: true,
        })
      : Promise.resolve(null),
    loadIndividualPixAsset(),
    !canUseIndividualPix && staticPixEligibility.allowed && staticPixEligibility.qrUrl
      ? staticPixEligibility.qrUrl.startsWith("data:image/png;base64,")
        ? Promise.resolve(parseDataUrlImageAsset(staticPixEligibility.qrUrl))
        : loadImageAsDataUrl(staticPixEligibility.qrUrl, {
            timeoutMs: 4000,
            preserveTransparency: false,
            maxDim: 1200,
            disableSmoothing: true,
          })
      : Promise.resolve(null),
  ]);

  const activePixAsset = individualPixAsset || (staticPixEligibility.allowed ? staticPixAsset : null);
  const activePixIsIndividual = Boolean(individualPixAsset);
  const resolvedPixAmount = activePixIsIndividual
    ? Number(options.pixAmount || order?.mpPixAmount || financials.remainingAmount)
    : staticPixEligibility.amountDue;
  const resolvedPixValidityLabel =
    activePixIsIndividual && candidateExpiresAt && Number.isFinite(Date.parse(candidateExpiresAt))
      ? new Date(Date.parse(candidateExpiresAt))
          .toLocaleString("pt-BR", {
            timeZone: "America/Sao_Paulo",
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })
          .replace(",", "")
      : "";

  /**
   * Renders the full receipt continuously (one or two copies separated by a cut marker).
   * Pass 1 uses draw=false strictly to measure exact dynamic height in mm using jsPDF font metrics.
   * Pass 2 creates the PDF with [58, exactHeightMm] and draws everything in a single continuous page.
   */
  const renderThermalPass = (targetDoc: jsPDF, draw: boolean): number => {
    let y = topY;

    const applyMonochromeState = () => {
      if (!draw) return;
      targetDoc.setTextColor(0, 0, 0);
      targetDoc.setDrawColor(0, 0, 0);
      targetDoc.setFillColor(255, 255, 255);
      targetDoc.setFont("Helvetica", "normal");
    };

    const drawDashedDivider = (atY: number, width = 0.35) => {
      if (!draw) return;
      targetDoc.setDrawColor(0, 0, 0);
      targetDoc.setLineWidth(width);
      targetDoc.setLineDashPattern([1.2, 1.0], 0);
      targetDoc.line(contentX, atY, contentRight, atY);
      targetDoc.setLineDashPattern([], 0);
    };

    const drawSolidDivider = (atY: number, width = 0.4) => {
      if (!draw) return;
      targetDoc.setDrawColor(0, 0, 0);
      targetDoc.setLineWidth(width);
      targetDoc.setLineDashPattern([], 0);
      targetDoc.line(contentX, atY, contentRight, atY);
    };

    const writeWrapped = (
      rawText: string,
      opts: {
        size?: number;
        style?: "normal" | "bold" | "italic";
        lineHeight?: number;
        indent?: number;
        align?: "left" | "center" | "right";
        gapAfter?: number;
      } = {}
    ) => {
      const size = Math.max(9, opts.size ?? 10);
      const style = opts.style ?? "normal";
      const lineHeight = opts.lineHeight ?? Math.max(3.8, size * 0.43);
      const indent = opts.indent ?? 0;
      const align = opts.align ?? "left";
      const text = sanitizeThermalPdfText(rawText).trim();
      if (!text) return;

      targetDoc.setFont("Helvetica", style);
      targetDoc.setFontSize(size);
      if (draw) targetDoc.setTextColor(0, 0, 0);

      const availW = Math.max(12, contentWidth - indent);
      const lines = targetDoc.splitTextToSize(text, availW) as string[];
      for (const line of lines) {
        if (draw) {
          const x =
            align === "center"
              ? centerX
              : align === "right"
                ? contentRight
                : contentX + indent;
          targetDoc.text(line, x, y + lineHeight * 0.78, align === "left" ? undefined : { align });
        }
        y += lineHeight;
      }
      if (opts.gapAfter) y += opts.gapAfter;
    };

    const writeKeyValue = (
      label: string,
      value: string,
      opts: {
        size?: number;
        valueSize?: number;
        style?: "normal" | "bold";
        valueStyle?: "normal" | "bold";
        lineHeight?: number;
        indent?: number;
        forceStack?: boolean;
      } = {}
    ) => {
      const size = Math.max(9, opts.size ?? 10);
      const valueSize = Math.max(9, opts.valueSize ?? size);
      const style = opts.style ?? "normal";
      const valueStyle = opts.valueStyle ?? style;
      const lineHeight = opts.lineHeight ?? Math.max(3.9, Math.max(size, valueSize) * 0.43);
      const indent = opts.indent ?? 0;
      const cleanLabel = sanitizeThermalPdfText(label).trim();
      const cleanValue = sanitizeThermalPdfText(value).trim();
      const availW = Math.max(12, contentWidth - indent);

      targetDoc.setFont("Helvetica", valueStyle);
      targetDoc.setFontSize(valueSize);
      const valueWidth = targetDoc.getTextWidth(cleanValue);

      targetDoc.setFont("Helvetica", style);
      targetDoc.setFontSize(size);
      const labelSingleWidth = targetDoc.getTextWidth(cleanLabel);

      // Stack label and value cleanly when sharing one line would crowd the 48mm width
      if (opts.forceStack || labelSingleWidth + valueWidth + 2.5 > availW) {
        writeWrapped(cleanLabel, { size, style, lineHeight: Math.max(3.8, size * 0.42), indent });
        writeWrapped(cleanValue, {
          size: valueSize,
          style: valueStyle,
          lineHeight: Math.max(3.8, valueSize * 0.43),
          align: "right",
        });
        return;
      }

      if (draw) {
        targetDoc.setTextColor(0, 0, 0);
        targetDoc.setFont("Helvetica", style);
        targetDoc.setFontSize(size);
        targetDoc.text(cleanLabel, contentX + indent, y + lineHeight * 0.78);
        targetDoc.setFont("Helvetica", valueStyle);
        targetDoc.setFontSize(valueSize);
        targetDoc.text(cleanValue, contentRight, y + lineHeight * 0.78, { align: "right" });
      }
      y += lineHeight;
    };

    for (let copyIndex = 0; copyIndex < copies; copyIndex++) {
      applyMonochromeState();

      // Continuous roll separator between copies (no forced page break)
      if (copyIndex > 0) {
        y += 4.5;
        drawDashedDivider(y, 0.45);
        y += 1.6;
        writeWrapped("CORTE AQUI", {
          size: 9,
          style: "bold",
          lineHeight: 3.6,
          align: "center",
        });
        y += 1.0;
        drawDashedDivider(y, 0.45);
        y += 4.0;
      }

      // ------------------------------------------------------------------
      // HEADER (optional monochrome logo, company name, CNPJ, contact, CUPOM NÃO FISCAL)
      // ------------------------------------------------------------------
      if (logoAsset) {
        try {
          const maxLogoW = 42;
          const maxLogoH = 14;
          const ratio = logoAsset.aspectRatio > 0 ? logoAsset.aspectRatio : 1;
          let drawW = maxLogoW;
          let drawH = drawW / ratio;
          if (drawH > maxLogoH) {
            drawH = maxLogoH;
            drawW = drawH * ratio;
          }
          if (draw) {
            const logoX = (pageWidth - drawW) / 2;
            targetDoc.setFillColor(255, 255, 255);
            targetDoc.rect(logoX, y, drawW, drawH, "F");
            targetDoc.addImage(logoAsset.dataUrl, logoAsset.format, logoX, y, drawW, drawH, undefined, "FAST");
          }
          y += drawH + 1.5;
        } catch {
          // Fallback gracefully to text-only header
        }
      }

      writeWrapped(storeName.toUpperCase(), {
        size: 12,
        style: "bold",
        lineHeight: 5.0,
        align: "center",
      });
      if (storeCnpj) {
        writeWrapped(`CNPJ: ${storeCnpj}`, {
          size: 9,
          style: "normal",
          lineHeight: 3.8,
          align: "center",
        });
      }
      if (storePhone) {
        writeWrapped(storePhone, {
          size: 9,
          style: "normal",
          lineHeight: 3.8,
          align: "center",
        });
      }
      y += 1.2;
      const boxH = 6.4;
      if (draw) {
        targetDoc.setLineWidth(0.45);
        targetDoc.setDrawColor(0, 0, 0);
        targetDoc.setLineDashPattern([], 0);
        targetDoc.rect(contentX, y, contentWidth, boxH);
        targetDoc.setFont("Helvetica", "bold");
        targetDoc.setFontSize(11);
        targetDoc.text(sanitizeThermalPdfText("CUPOM NÃO FISCAL"), centerX, y + 4.4, {
          align: "center",
        });
      }
      y += boxH + 1.2;

      if (copies === 2) {
        writeWrapped(copyIndex === 0 ? "VIA 1/2 — PRODUÇÃO" : "VIA 2/2 — CLIENTE", {
          size: 9,
          style: "bold",
          lineHeight: 3.9,
          align: "center",
        });
      }
      y += 0.8;
      drawDashedDivider(y);
      y += 2.2;

      // ------------------------------------------------------------------
      // ORDER ID & DATE
      // ------------------------------------------------------------------
      writeKeyValue("PEDIDO:", `#${orderCode}`, {
        size: 10,
        valueSize: 12,
        style: "bold",
        lineHeight: 4.9,
      });
      writeWrapped(`DATA: ${createdDateLabel}`, {
        size: 9,
        style: "normal",
        lineHeight: 3.9,
      });
      y += 1.2;
      drawDashedDivider(y);
      y += 2.2;

      // ------------------------------------------------------------------
      // CUSTOMER (PF / PJ)
      // ------------------------------------------------------------------
      writeWrapped("CLIENTE", { size: 12, style: "bold", lineHeight: 4.8 });
      if (thermalClientDoc.isPJ) {
        writeWrapped(
          thermalClientDoc.tradeName ||
            thermalClientDoc.legalName ||
            thermalClientDoc.displayName,
          {
            size: 10,
            style: "bold",
            lineHeight: 4.3,
          }
        );
        if (thermalClientDoc.tradeName && thermalClientDoc.legalName) {
          writeWrapped(`Razão: ${thermalClientDoc.legalName}`, {
            size: 9,
            style: "normal",
            lineHeight: 3.9,
          });
        }
        if (thermalClientDoc.formattedCnpj) {
          writeWrapped(`CNPJ: ${thermalClientDoc.formattedCnpj}`, {
            size: 9,
            style: "normal",
            lineHeight: 3.9,
          });
        }
        if (thermalClientDoc.responsibleName) {
          writeWrapped(`Resp.: ${thermalClientDoc.responsibleName}`, {
            size: 9,
            style: "normal",
            lineHeight: 3.9,
          });
        }
        if (thermalClientDoc.contact) {
          writeWrapped(`TEL: ${thermalClientDoc.contact}`, {
            size: 9,
            style: "normal",
            lineHeight: 3.9,
          });
        }
      } else {
        writeWrapped(
          thermalClientDoc.displayName === "Cliente não informado"
            ? "Cliente"
            : thermalClientDoc.displayName,
          {
            size: 10,
            style: "bold",
            lineHeight: 4.3,
          }
        );
        if (thermalClientDoc.contact) {
          writeWrapped(`TEL: ${thermalClientDoc.contact}`, {
            size: 10,
            style: "normal",
            lineHeight: 4.2,
          });
        }
      }
      y += 1.2;
      drawDashedDivider(y);
      y += 2.2;

      // ------------------------------------------------------------------
      // ITEMS
      // ------------------------------------------------------------------
      writeWrapped(`PRODUTOS (${safeItems.length})`, {
        size: 12,
        style: "bold",
        lineHeight: 4.9,
        gapAfter: 0.8,
      });

      if (safeItems.length === 0) {
        writeWrapped("Nenhum item informado.", { size: 10, style: "normal", lineHeight: 4.2 });
      } else {
        safeItems.forEach((item: any, idx: number) => {
          const totals = computeOrderItemTotals(item);
          const details = collectItemCustomizationLines(item);
          const itemName = sanitizeThermalPdfText(item?.product_name || item?.name || "Produto").trim();

          if (idx > 0) {
            y += 1.2;
            drawDashedDivider(y);
            y += 2.0;
          }

          writeWrapped(`${details.qty}x ${itemName}`, {
            size: 10,
            style: "bold",
            lineHeight: 4.2,
          });
          writeKeyValue(`Unit.: ${money(totals.baseUnitPrice)}`, money(totals.totalItem), {
            size: 9,
            valueSize: 10,
            style: "normal",
            valueStyle: "bold",
            lineHeight: 4.2,
          });

          if (details.addonLines.length > 0) {
            writeWrapped("Adicionais:", {
              size: 9,
              style: "bold",
              lineHeight: 3.9,
              indent: 1.5,
            });
            for (const addon of details.addonLines) {
              writeKeyValue(`+ ${addon.label}`, money(addon.value), {
                size: 9,
                style: "normal",
                lineHeight: 3.9,
                indent: 2,
              });
            }
          }
        });
      }

      y += 1.4;
      drawDashedDivider(y);
      y += 2.2;

      // ------------------------------------------------------------------
      // ORDER-LEVEL CUSTOMIZATIONS
      // ------------------------------------------------------------------
      if (hasOrderCustomizations) {
        writeWrapped("PERSONALIZAÇÃO", { size: 12, style: "bold", lineHeight: 4.9 });
        if (order?.customizationName) {
          writeWrapped(`Nome: ${order.customizationName}`, { size: 10, lineHeight: 4.2 });
        }
        if (customizationAge) {
          writeWrapped(`Idade: ${customizationAge}`, { size: 10, lineHeight: 4.2 });
        }
        if (order?.customizationTheme) {
          writeWrapped(`Tema: ${order.customizationTheme}`, { size: 10, lineHeight: 4.2 });
        }
        if (order?.customizationColors) {
          writeWrapped(`Cores: ${order.customizationColors}`, { size: 10, lineHeight: 4.2 });
        }
        if (order?.customizationArtText) {
          writeWrapped(`Texto arte: ${order.customizationArtText}`, { size: 10, lineHeight: 4.2 });
        }
        if (order?.customizationEventDate) {
          writeWrapped(
            `Evento: ${formatOrderDateBR(order.customizationEventDate) || order.customizationEventDate}`,
            { size: 10, lineHeight: 4.2 }
          );
        }
        if (order?.customizationNotes) {
          writeWrapped(`Notas: ${order.customizationNotes}`, { size: 10, lineHeight: 4.2 });
        }
        y += 1.2;
        drawDashedDivider(y);
        y += 2.2;
      }

      // ------------------------------------------------------------------
      // TOTALS & PAYMENT
      // ------------------------------------------------------------------
      writeKeyValue("SUBTOTAL:", money(financials.subtotal), { size: 10, lineHeight: 4.3 });
      writeKeyValue(
        "DESCONTO:",
        financials.discount > 0 ? `- ${money(financials.discount)}` : money(0),
        { size: 10, lineHeight: 4.3 }
      );
      writeKeyValue(
        financials.isPickup ? "RETIRADA:" : "FRETE:",
        financials.isPickup
          ? financials.pickupFee > 0
            ? money(financials.pickupFee)
            : "GRÁTIS"
          : money(financials.shipping),
        { size: 10, lineHeight: 4.3 }
      );

      y += 0.8;
      drawSolidDivider(y, 0.45);
      y += 1.6;
      writeKeyValue("TOTAL:", money(financials.total), {
        size: 12,
        valueSize: 14,
        style: "bold",
        valueStyle: "bold",
        lineHeight: 5.8,
      });
      y += 0.6;
      if (paymentInfo.tone === "partial" || financials.paidAmount > 0.01) {
        writeKeyValue("VALOR QUITADO:", money(financials.paidAmount), { size: 9, lineHeight: 3.9 });
      }
      if (financials.remainingAmount > 0.01) {
        writeKeyValue("SALDO PENDENTE:", money(financials.remainingAmount), {
          size: 9,
          style: "bold",
          lineHeight: 4.1,
        });
      }
      y += 0.4;
      writeWrapped(`SITUAÇÃO: ${paymentInfo.label}`, {
        size: 10,
        style: "bold",
        lineHeight: 4.3,
      });
      y += 1.2;
      drawDashedDivider(y);
      y += 2.2;

      // ------------------------------------------------------------------
      // PIX QR CODE (Individual Mercado Pago w/ validity, or Static fallback)
      // ------------------------------------------------------------------
      if (activePixAsset) {
        const qrBoxSize = THERMAL_PIX_QR_SIZE_MM; // 30 × 30 mm centered inside 48 mm area
        const ratio = activePixAsset.aspectRatio > 0 ? activePixAsset.aspectRatio : 1;
        let qrDrawW = qrBoxSize;
        let qrDrawH = qrDrawW / ratio;
        if (qrDrawH > qrBoxSize) {
          qrDrawH = qrBoxSize;
          qrDrawW = qrDrawH * ratio;
        }

        if (draw) {
          targetDoc.setTextColor(0, 0, 0);
          targetDoc.setFont("Helvetica", "bold");
          targetDoc.setFontSize(12);
          targetDoc.text("PAGUE VIA PIX", centerX, y + 3.8, { align: "center" });
        }
        y += 5.4;

        if (activePixIsIndividual) {
          if (draw) {
            targetDoc.setFont("Helvetica", "normal");
            targetDoc.setFontSize(9);
            targetDoc.text("PIX Individual - Mercado Pago", centerX, y + 2.8, { align: "center" });
          }
          y += 4.0;
        }

        if (draw) {
          const qrBoxX = (pageWidth - qrBoxSize) / 2;
          const qrX = (pageWidth - qrDrawW) / 2;
          const qrY = y;
          targetDoc.setFillColor(255, 255, 255);
          targetDoc.rect(qrBoxX, qrY, qrBoxSize, qrDrawH, "F");
          // Embed lossless PNG with NO compression/resampling so QR modules remain razor-sharp
          targetDoc.addImage(
            activePixAsset.dataUrl,
            activePixAsset.format,
            qrX,
            qrY,
            qrDrawW,
            qrDrawH,
            undefined,
            "NONE"
          );
        }
        y += qrDrawH + 2.2;

        if (draw) {
          targetDoc.setTextColor(0, 0, 0);
          targetDoc.setFont("Helvetica", "bold");
          targetDoc.setFontSize(10);
          targetDoc.text("VALOR A PAGAR", centerX, y + 3.2, { align: "center" });
        }
        y += 4.4;

        if (draw) {
          targetDoc.setFont("Helvetica", "bold");
          targetDoc.setFontSize(14);
          targetDoc.text(money(resolvedPixAmount), centerX, y + 4.4, { align: "center" });
        }
        y += 5.6;

        if (activePixIsIndividual && resolvedPixValidityLabel) {
          if (draw) {
            targetDoc.setFont("Helvetica", "normal");
            targetDoc.setFontSize(9);
            targetDoc.text(`Valido ate: ${resolvedPixValidityLabel}`, centerX, y + 3.0, {
              align: "center",
            });
          }
          y += 4.4;
        } else {
          y += 0.6;
        }

        drawDashedDivider(y);
        y += 2.2;
      }

      // ------------------------------------------------------------------
      // DELIVERY / PICKUP FORECAST
      // ------------------------------------------------------------------
      writeWrapped(deliveryInfo.isPickup ? "RETIRADA" : "ENTREGA / ENVIO", {
        size: 12,
        style: "bold",
        lineHeight: 4.9,
      });
      writeWrapped(deliveryInfo.typeLabel, { size: 10, lineHeight: 4.2 });
      if (deliveryInfo.productionLeadTimeLabel) {
        writeWrapped(`Produção: ${deliveryInfo.productionLeadTimeLabel}`, {
          size: 9,
          lineHeight: 3.9,
        });
      }
      writeWrapped(`Previsão: ${deliveryInfo.forecastLabel}`, {
        size: 10,
        style: "bold",
        lineHeight: 4.3,
      });
      if (deliveryInfo.addressLine) {
        writeWrapped(`End.: ${deliveryInfo.addressLine}`, { size: 9, lineHeight: 3.9 });
      }
      y += 1.2;
      drawDashedDivider(y);
      y += 2.2;

      // ------------------------------------------------------------------
      // OBSERVATIONS
      // ------------------------------------------------------------------
      if (obsText) {
        writeWrapped("OBSERVAÇÕES", { size: 12, style: "bold", lineHeight: 4.9 });
        const paragraphs = obsText.split(/\r?\n/);
        for (const p of paragraphs) {
          if (!p.trim()) {
            y += 2.0;
            continue;
          }
          writeWrapped(p, { size: 9, lineHeight: 3.9 });
        }
        y += 1.2;
        drawDashedDivider(y);
        y += 2.2;
      }

      // ------------------------------------------------------------------
      // FOOTER
      // ------------------------------------------------------------------
      targetDoc.setFont("Helvetica", "normal");
      targetDoc.setFontSize(9);
      const footerLines = targetDoc.splitTextToSize(footerText, contentWidth) as string[];

      if (draw) {
        targetDoc.setTextColor(0, 0, 0);
        targetDoc.setFont("Helvetica", "bold");
        targetDoc.setFontSize(10);
        targetDoc.text(`#${orderCode}`, centerX, y + 3.3, { align: "center" });
      }
      y += 4.6;

      if (draw) {
        targetDoc.setFont("Helvetica", "normal");
        targetDoc.setFontSize(9);
      }
      for (const fLine of footerLines) {
        if (draw) {
          targetDoc.text(fLine, centerX, y + 3.0, { align: "center" });
        }
        y += 3.9;
      }
    }

    return y;
  };

  // Pass 1: exact content height measurement with identical font metrics
  const measureDoc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: [pageWidth, 1000],
  });
  const measuredEndY = renderThermalPass(measureDoc, false);
  const finalPageHeight = computeThermalContinuousHeightMm(
    measuredEndY,
    vertMargin + THERMAL_BOTTOM_FEED_MM
  );

  // Pass 2: render entire receipt continuously in a single dynamic-height page
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: [pageWidth, finalPageHeight],
    compress: true,
  });
  renderThermalPass(doc, true);

  const blob = doc.output("blob");
  const filename = buildOrderThermalFilename(order);
  return { doc, blob, filename, pageCount: 1, heightMm: finalPageHeight };
};

/**
 * Generates and downloads the monochrome 58 mm continuous-roll thermal receipt PDF.
 */
export const exportOrderThermalReceiptPDF = async (
  order: Order,
  settings: Partial<SiteSettings> = {},
  options: ThermalReceiptPDFOptions = {}
): Promise<{ blob: Blob; filename: string; pageCount: number; heightMm: number }> => {
  const { blob, filename, pageCount, heightMm } = await buildOrderThermalReceiptPDF(
    order,
    settings,
    options
  );
  if (typeof document !== "undefined") {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return { blob, filename, pageCount, heightMm };
};

/**
 * Opens the monochrome 58 mm continuous-roll thermal receipt PDF in a new browser tab for preview / printing.
 */
export const previewOrderThermalReceiptPDF = async (
  order: Order,
  settings: Partial<SiteSettings> = {},
  options: ThermalReceiptPDFOptions = {}
): Promise<string> => {
  const { blob, filename } = await buildOrderThermalReceiptPDF(order, settings, options);
  const url = URL.createObjectURL(blob);
  openExternalUrl(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
  return url;
};

/**
 * Exports a PDF report summarizing the list of orders currently displayed on the table.
 */
export const exportOrdersReportPDF = (orders: Order[], companyId: string) => {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  let y = 18;

  doc.setFont("Helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor("#0F2C59");
  doc.text("RELATÓRIO DE PEDIDOS CADASTRADOS", 15, y);
  y += 6;

  doc.setFont("Helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor("#475569");
  doc.text(
    `${OFFICIAL_COMPANY_NAME} | Filtro ativo: ${orders.length} ${orders.length === 1 ? "pedido listado" : "pedidos listados"}`,
    15,
    y
  );
  doc.text(`Data: ${safeFormat(new Date(), "dd/MM/yyyy HH:mm")}`, 195, y, { align: "right" });
  y += 8;

  autoTable(doc, {
    startY: y,
    head: [["CÓDIGO", "CLIENTE", "STATUS", "LOGÍSTICA", "TOTAL"]],
    body: orders.map((order) => [
      resolveOrderCode(order),
      String(order.customerName || "Cliente").trim(),
      resolveOrderStatusLabelPT(order.status),
      resolveOrderDeliveryInfo(order).typeLabel,
      formatCurrency(resolveOrderFinancials(order).total),
    ]),
    theme: "grid",
    headStyles: { fillColor: "#0F2C59", textColor: "#FFFFFF", fontSize: 8.5 },
    bodyStyles: { textColor: "#1B2537", fontSize: 8 },
    columnStyles: {
      4: { halign: "right", fontStyle: "bold" },
    },
    margin: { left: 15, right: 15, bottom: 18 },
  });

  const pdfBlob = doc.output("blob");
  const pdfUrl = URL.createObjectURL(pdfBlob);
  openExternalUrl(pdfUrl, `Relatorio_Pedidos_${companyId || "Geral"}.pdf`);
  setTimeout(() => URL.revokeObjectURL(pdfUrl), 60_000);
};

// ============================================================================
// SHARED A6 LABEL & ACTIVE ORDERS VERIFICATION PDF BUILDER (105 × 148 mm)
// ============================================================================

export interface OrderLabelUnit {
  productName: string;
  quantity: number;
  unitLabel?: string;
}

export interface OrderLabelPdfOptions {
  /** Kept optional only for call-site compatibility; format is strictly A6 (105 × 148 mm). */
  heightMm?: number;
  units?: OrderLabelUnit[];
  linkedCustomer?: Partial<Customer> | null;
}

export interface ActiveOrdersVerificationPDFOptions {
  customersById?: Record<string, Partial<Customer> | null | undefined>;
}

function drawA6TableHeader(
  doc: jsPDF,
  xStart: number,
  yStart: number,
  bodyFont: string
): number {
  const headerH = 8.4;
  const colW = A6_COL_WIDTHS_MM;
  const navy = "#0F2C59";

  doc.setFillColor(navy);
  doc.rect(xStart, yStart, A6_CONTENT_WIDTH_MM, headerH, "F");

  doc.setFont(bodyFont, "bold");
  doc.setFontSize(8.2);
  doc.setTextColor("#FFFFFF");

  const statusX = xStart + 1.2;
  const nameX = xStart + colW.status + 1.2;
  const qtyCenterX = xStart + colW.status + colW.name + colW.qty / 2;
  const delCenterX = xStart + colW.status + colW.name + colW.qty + colW.delivery / 2;

  doc.text("STATUS", statusX, yStart + 5.1, { align: "left" });
  doc.text("NOME DO", nameX, yStart + 3.6, { align: "left" });
  doc.text("PRODUTO", nameX, yStart + 6.7, { align: "left" });
  doc.text("QTD", qtyCenterX, yStart + 5.1, { align: "center" });
  doc.text("DT. DE", delCenterX, yStart + 3.6, { align: "center" });
  doc.text("ENTREGA", delCenterX, yStart + 6.7, { align: "center" });

  return yStart + headerH;
}

function renderOrderA6PagesToDoc(
  doc: jsPDF,
  order: Partial<Order>,
  brand: A6CompanyBrandInfo,
  assets: { logo: LoadedLogoAsset | null; isotipo: LoadedLogoAsset | null },
  bodyFont: string,
  addLeadingPage: boolean,
  linkedCustomer?: Partial<Customer> | null
): void {
  const navy = "#0F2C59";
  const gold = "#D4AF37";
  const borderLight = "#D8CEBC";
  const rowBorder = "#E2D9C8";
  const textDark = "#1B2537";
  const textMuted = "#475569";
  const discountColor = "#9F1239";

  const pad = A6_MARGIN_MM; // 5 mm
  const contentW = A6_CONTENT_WIDTH_MM; // 95 mm
  const rightX = A6_WIDTH_MM - pad; // 100 mm
  const colW = A6_COL_WIDTHS_MM;
  const maxY = A6_HEIGHT_MM - pad; // 143 mm

  const orderCode = resolveOrderCode(order);
  const financials = resolveOrderFinancials(order);
  const clientDoc = resolveOrderCustomerDocumentInfo(order, linkedCustomer);
  const pjRespContactLine = [
    clientDoc.responsibleName ? `Resp.: ${clientDoc.responsibleName}` : "",
    clientDoc.contact || "",
  ]
    .filter(Boolean)
    .join(" • ");
  const shippingAmount = financials.isPickup ? financials.pickupFee : financials.shipping;
  const shippingLabel = financials.isPickup ? "Retirada" : "Frete";

  const rows = buildA6OrderRows(order);
  const page1Limit = estimateA6Page1TableBodyLimitMm(clientDoc);
  const itemPages = paginateA6OrderRows(rows, page1Limit);
  const totalOrderPages = itemPages.length;

  const money = (v: number) => formatCurrency(Number(v) || 0);

  const drawContainedImage = (
    asset: LoadedLogoAsset,
    boxX: number,
    boxY: number,
    boxW: number,
    boxH: number
  ): { drawnH: number } => {
    const ratio = asset.aspectRatio > 0 ? asset.aspectRatio : 1;
    let dw = boxW;
    let dh = dw / ratio;
    if (dh > boxH) {
      dh = boxH;
      dw = dh * ratio;
    }
    const dx = boxX + (boxW - dw) / 2;
    const dy = boxY + (boxH - dh) / 2;
    doc.addImage(asset.dataUrl, asset.format, dx, dy, dw, dh);
    return { drawnH: dh };
  };

  itemPages.forEach((pageRows, pageIdx) => {
    const isContinuation = pageIdx > 0;
    if (addLeadingPage || isContinuation) {
      doc.addPage([A6_WIDTH_MM, A6_HEIGHT_MM], "portrait");
    }

    // Ensure clean white background
    doc.setFillColor("#FFFFFF");
    doc.rect(0, 0, A6_WIDTH_MM, A6_HEIGHT_MM, "F");

    let y = pad;

    if (!isContinuation) {
      // ------------------------------------------------------------------
      // 1. HEADER: 5 × 5 cm isotipo left + centered logo / CNPJ / contact
      // ------------------------------------------------------------------
      const isoSize = A6_ISOTIPO_SIZE_MM; // 50 mm
      const gap = 3;
      const rightAreaX = pad + isoSize + gap;
      const rightAreaW = contentW - isoSize - gap; // 42 mm
      const rightCenterX = rightAreaX + rightAreaW / 2;

      if (assets.isotipo) {
        try {
          drawContainedImage(assets.isotipo, pad, y, isoSize, isoSize);
        } catch {
          doc.setDrawColor(gold);
          doc.setLineWidth(0.3);
          doc.rect(pad, y, isoSize, isoSize, "S");
        }
      } else {
        doc.setDrawColor(gold);
        doc.setLineWidth(0.25);
        doc.rect(pad, y, isoSize, isoSize, "S");
        const cx = pad + isoSize / 2;
        const cy = y + isoSize / 2;
        doc.line(cx, cy - 8, cx + 8, cy);
        doc.line(cx + 8, cy, cx, cy + 8);
        doc.line(cx, cy + 8, cx - 8, cy);
        doc.line(cx - 8, cy, cx, cy - 8);
      }

      // Compute right column block height so logo + CNPJ + contact stay vertically centered
      doc.setFont(bodyFont, "normal");
      doc.setFontSize(9);
      const cnpjLines = brand.cnpj
        ? (doc.splitTextToSize(`CNPJ: ${brand.cnpj}`, rightAreaW) as string[])
        : [];
      const contactLines = brand.contact
        ? (doc.splitTextToSize(brand.contact, rightAreaW) as string[])
        : [];
      const metaTextH = (cnpjLines.length + contactLines.length) * 3.6 + (cnpjLines.length || contactLines.length ? 2.2 : 0);
      const maxLogoBoxH = Math.max(14, Math.min(26, isoSize - metaTextH));

      let blockH = maxLogoBoxH + metaTextH;
      let storeNameLines: string[] = [];
      let actualLogoW = rightAreaW;
      let actualLogoH = maxLogoBoxH;
      if (assets.logo) {
        const ratio = assets.logo.aspectRatio > 0 ? assets.logo.aspectRatio : 1;
        actualLogoW = rightAreaW;
        actualLogoH = actualLogoW / ratio;
        if (actualLogoH > maxLogoBoxH) {
          actualLogoH = maxLogoBoxH;
          actualLogoW = actualLogoH * ratio;
        }
        blockH = actualLogoH + metaTextH;
      } else {
        doc.setFont(bodyFont, "bold");
        doc.setFontSize(10);
        storeNameLines = (doc.splitTextToSize(brand.storeName, rightAreaW) as string[]).slice(0, 3);
        blockH = storeNameLines.length * 4.2 + metaTextH;
      }

      let ry = y + Math.max(0, (isoSize - blockH) / 2);

      if (assets.logo) {
        try {
          const { drawnH } = drawContainedImage(assets.logo, rightAreaX, ry, rightAreaW, actualLogoH);
          ry += drawnH + 2.4;
        } catch {
          doc.setFont(bodyFont, "bold");
          doc.setFontSize(10);
          doc.setTextColor(navy);
          const fallbackLines = (doc.splitTextToSize(brand.storeName, rightAreaW) as string[]).slice(0, 3);
          fallbackLines.forEach((line) => {
            doc.text(line, rightCenterX, ry + 3.4, { align: "center" });
            ry += 4.2;
          });
          ry += 2.0;
        }
      } else {
        doc.setFont(bodyFont, "bold");
        doc.setFontSize(10);
        doc.setTextColor(navy);
        storeNameLines.forEach((line) => {
          doc.text(line, rightCenterX, ry + 3.4, { align: "center" });
          ry += 4.2;
        });
        ry += 2.0;
      }

      doc.setFont(bodyFont, "normal");
      doc.setFontSize(9);
      doc.setTextColor(textMuted);
      for (const line of cnpjLines) {
        doc.text(line, rightCenterX, ry + 3.0, { align: "center" });
        ry += 3.6;
      }
      for (const line of contactLines) {
        doc.text(line, rightCenterX, ry + 3.0, { align: "center" });
        ry += 3.6;
      }

      y += isoSize + 2.2;

      // Hairline gold divider
      doc.setDrawColor(gold);
      doc.setLineWidth(0.35);
      doc.line(pad, y, rightX, y);
      y += 2.8;

      // ------------------------------------------------------------------
      // 2. DADOS DO CLIENTE
      // ------------------------------------------------------------------
      doc.setFont(bodyFont, "bold");
      doc.setFontSize(10);
      doc.setTextColor(navy);
      doc.text("DADOS DO CLIENTE", pad, y + 3.2);
      y += 4.4;

      if (clientDoc.isPJ) {
        const primaryPjName =
          clientDoc.tradeName || clientDoc.legalName || clientDoc.displayName;
        doc.setFont(bodyFont, "bold");
        doc.setFontSize(9.2);
        doc.setTextColor(textDark);
        const primaryLines = (
          doc.splitTextToSize(primaryPjName, contentW) as string[]
        ).slice(0, 2);
        for (const line of primaryLines) {
          doc.text(line, pad, y + 2.9);
          y += 3.6;
        }

        if (clientDoc.tradeName && clientDoc.legalName) {
          doc.setFont(bodyFont, "normal");
          doc.setFontSize(8);
          doc.setTextColor(textDark);
          const razaoLines = (
            doc.splitTextToSize(`Razão: ${clientDoc.legalName}`, contentW) as string[]
          ).slice(0, 2);
          for (const line of razaoLines) {
            doc.text(line, pad, y + 2.5);
            y += 3.1;
          }
        }

        if (clientDoc.formattedCnpj) {
          doc.setFont(bodyFont, "normal");
          doc.setFontSize(8);
          doc.setTextColor(textMuted);
          doc.text(`CNPJ: ${clientDoc.formattedCnpj}`, pad, y + 2.5);
          y += 3.1;
        }

        if (pjRespContactLine) {
          doc.setFont(bodyFont, "normal");
          doc.setFontSize(8);
          doc.setTextColor(textMuted);
          const respLines = (
            doc.splitTextToSize(pjRespContactLine, contentW) as string[]
          ).slice(0, 2);
          for (const line of respLines) {
            doc.text(line, pad, y + 2.5);
            y += 3.1;
          }
        }
      } else {
        doc.setFont(bodyFont, "normal");
        doc.setFontSize(10);
        doc.setTextColor(textDark);
        const clientLines = (
          doc.splitTextToSize(clientDoc.displayName, contentW) as string[]
        ).slice(0, 2);
        for (const line of clientLines) {
          doc.text(line, pad, y + 3.2);
          y += 4.1;
        }
        if (clientDoc.contact) {
          doc.setFontSize(9);
          doc.setTextColor(textMuted);
          doc.text(clientDoc.contact, pad, y + 2.9);
          y += 3.8;
        }
      }

      y += 1.6;
      doc.setDrawColor(borderLight);
      doc.setLineWidth(0.25);
      doc.line(pad, y, rightX, y);
      y += 2.8;

      // ------------------------------------------------------------------
      // 3. DADOS DO PEDIDO (compact full-width lines)
      // ------------------------------------------------------------------
      doc.setFont(bodyFont, "bold");
      doc.setFontSize(10);
      doc.setTextColor(navy);
      doc.text("DADOS DO PEDIDO", pad, y + 3.2);
      y += 4.4;

      // Row 1: Pedido #CODE | Desconto
      doc.setFontSize(9);
      doc.setFont(bodyFont, "normal");
      doc.setTextColor(textDark);
      doc.text(`Pedido: `, pad, y + 3.0);
      const pedidoLabelW = doc.getTextWidth("Pedido: ");
      doc.setFont(bodyFont, "bold");
      doc.setTextColor(navy);
      doc.text(`#${orderCode}`, pad + pedidoLabelW, y + 3.0);

      const discountText =
        financials.discount > 0 ? `-${money(financials.discount)}` : money(0);
      doc.setFont(bodyFont, "bold");
      const discountValW = doc.getTextWidth(discountText);
      doc.setTextColor(financials.discount > 0 ? discountColor : textDark);
      doc.text(discountText, rightX, y + 3.0, { align: "right" });
      doc.setFont(bodyFont, "normal");
      doc.setTextColor(textDark);
      doc.text("Desconto: ", rightX - discountValW, y + 3.0, { align: "right" });
      y += 4.2;

      // Row 2: Frete/Retirada | Total final (10pt bold)
      doc.setFont(bodyFont, "normal");
      doc.setFontSize(9);
      doc.setTextColor(textDark);
      doc.text(`${shippingLabel}: `, pad, y + 3.2);
      const shipLabelW = doc.getTextWidth(`${shippingLabel}: `);
      doc.setFont(bodyFont, "bold");
      doc.text(money(shippingAmount), pad + shipLabelW, y + 3.2);

      doc.setFont(bodyFont, "bold");
      doc.setFontSize(10);
      doc.setTextColor(navy);
      doc.text(`Total: ${money(financials.total)}`, rightX, y + 3.2, { align: "right" });
      y += 5.0;

      doc.setDrawColor(borderLight);
      doc.setLineWidth(0.25);
      doc.line(pad, y, rightX, y);
      y += 2.6;
    } else {
      // Compact continuation bar on page 2+
      doc.setFont(bodyFont, "bold");
      doc.setFontSize(10);
      doc.setTextColor(navy);
      doc.text(`Pedido #${orderCode} — Continuação`, pad, y + 3.4);
      doc.setFont(bodyFont, "normal");
      doc.setFontSize(9);
      doc.setTextColor(textMuted);
      doc.text(`Pág. ${pageIdx + 1}/${totalOrderPages}`, rightX, y + 3.4, { align: "right" });
      y += 5.4;
      doc.setDrawColor(gold);
      doc.setLineWidth(0.35);
      doc.line(pad, y, rightX, y);
      y += 2.4;
    }

    // ------------------------------------------------------------------
    // 4. TABELA DE PRODUTOS (4 columns, Royal Blue header, NO QR Code)
    // ------------------------------------------------------------------
    y = drawA6TableHeader(doc, pad, y, bodyFont);

    if (pageRows.length === 0) {
      doc.setFont(bodyFont, "normal");
      doc.setFontSize(9);
      doc.setTextColor(textMuted);
      doc.text("Nenhum produto informado.", pad + contentW / 2, y + 5.2, { align: "center" });
      doc.setDrawColor(rowBorder);
      doc.setLineWidth(0.2);
      doc.line(pad, y + 7.4, rightX, y + 7.4);
    } else {
      const statusX = pad + 1.2;
      const nameX = pad + colW.status + 1.2;
      const qtyCenterX = pad + colW.status + colW.name + colW.qty / 2;
      const delCenterX = pad + colW.status + colW.name + colW.qty + colW.delivery / 2;

      for (const row of pageRows) {
        doc.setFont(bodyFont, "normal");
        doc.setFontSize(8.8);
        const statusLines = doc.splitTextToSize(row.status, colW.status - 2.6) as string[];
        doc.setFontSize(9.2);
        const nameLines = doc.splitTextToSize(row.productName, colW.name - 3.6) as string[];
        doc.setFontSize(8.8);
        const delLines = doc.splitTextToSize(row.deliveryDate, colW.delivery - 2.0) as string[];

        const maxLines = Math.max(statusLines.length, nameLines.length, delLines.length, 1);
        const rowH = maxLines * 3.8 + 3.0;

        // Guard against any tight overflow by adding a continuation A6 page with repeated table header
        if (y + rowH > maxY - (totalOrderPages > 1 ? 4.5 : 0)) {
          doc.addPage([A6_WIDTH_MM, A6_HEIGHT_MM], "portrait");
          doc.setFillColor("#FFFFFF");
          doc.rect(0, 0, A6_WIDTH_MM, A6_HEIGHT_MM, "F");
          y = pad;
          doc.setFont(bodyFont, "bold");
          doc.setFontSize(10);
          doc.setTextColor(navy);
          doc.text(`Pedido #${orderCode} — Continuação`, pad, y + 3.4);
          y += 5.4;
          doc.setDrawColor(gold);
          doc.setLineWidth(0.35);
          doc.line(pad, y, rightX, y);
          y += 2.4;
          y = drawA6TableHeader(doc, pad, y, bodyFont);
        }

        const textTopY = y + 4.0;

        doc.setFont(bodyFont, "normal");
        doc.setFontSize(8.8);
        doc.setTextColor(navy);
        statusLines.forEach((line, i) => {
          doc.text(line, statusX, textTopY + i * 3.8, { align: "left" });
        });

        doc.setFont(bodyFont, "normal");
        doc.setFontSize(9.2);
        doc.setTextColor(textDark);
        nameLines.forEach((line, i) => {
          doc.text(line, nameX, textTopY + i * 3.8, { align: "left" });
        });

        doc.setFont(bodyFont, "bold");
        doc.setFontSize(9.5);
        doc.setTextColor(textDark);
        doc.text(String(row.quantity), qtyCenterX, textTopY, { align: "center" });

        doc.setFont(bodyFont, "normal");
        doc.setFontSize(8.8);
        doc.setTextColor(textDark);
        delLines.forEach((line, i) => {
          doc.text(line, delCenterX, textTopY + i * 3.8, { align: "center" });
        });

        y += rowH;
        doc.setDrawColor(rowBorder);
        doc.setLineWidth(0.2);
        doc.line(pad, y, rightX, y);
      }
    }

    // Subtle page indicator when a single order spans multiple A6 pages
    if (totalOrderPages > 1 && !isContinuation) {
      doc.setFont(bodyFont, "normal");
      doc.setFontSize(9);
      doc.setTextColor(textMuted);
      doc.text(`Pág. ${pageIdx + 1}/${totalOrderPages}`, rightX, maxY - 0.5, {
        align: "right",
      });
    }
  });
}

export const buildOrderLabelPDF = async (
  order: Partial<Order>,
  settings: Partial<SiteSettings> = {},
  options: OrderLabelPdfOptions = {}
): Promise<{ doc: jsPDF; blob: Blob; filename: string; pageCount: number }> => {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: [A6_WIDTH_MM, A6_HEIGHT_MM],
    compress: true,
  });

  const brand = resolveA6CompanyBrandInfo(settings);
  const [fonts, logo, isotipo] = await Promise.all([
    registerQuoteFonts(doc),
    loadImageAsDataUrl(brand.logoUrl, { preserveTransparency: true, maxDim: 720, timeoutMs: 3000 }),
    loadImageAsDataUrl(brand.isotipoUrl, { preserveTransparency: true, maxDim: 720, timeoutMs: 3000 }),
  ]);

  renderOrderA6PagesToDoc(
    doc,
    order,
    brand,
    { logo, isotipo },
    fonts.bodyFamily,
    false,
    options.linkedCustomer
  );

  const filename = buildOrderLabelFilename(order);
  const blob = doc.output("blob");
  return {
    doc,
    blob,
    filename,
    pageCount: doc.getNumberOfPages(),
  };
};

export const exportOrderLabelPDF = async (
  order: Partial<Order>,
  settings: Partial<SiteSettings> = {},
  options: OrderLabelPdfOptions = {}
): Promise<{ pageCount: number; filename: string; blob: Blob }> => {
  const { doc, blob, filename, pageCount } = await buildOrderLabelPDF(order, settings, options);
  doc.save(filename);
  return { pageCount, filename, blob };
};

export const buildActiveOrdersVerificationPDF = async (
  orders: Order[],
  companyId: string,
  settings: Partial<SiteSettings> = {},
  options: ActiveOrdersVerificationPDFOptions = {}
): Promise<{ doc: jsPDF; blob: Blob; filename: string; pageCount: number }> => {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: [A6_WIDTH_MM, A6_HEIGHT_MM],
    compress: true,
  });

  const validOrders = Array.isArray(orders) ? orders : [];
  const brand = resolveA6CompanyBrandInfo(settings);
  const [fonts, logo, isotipo] = await Promise.all([
    registerQuoteFonts(doc),
    loadImageAsDataUrl(brand.logoUrl, { preserveTransparency: true, maxDim: 720, timeoutMs: 3000 }),
    loadImageAsDataUrl(brand.isotipoUrl, { preserveTransparency: true, maxDim: 720, timeoutMs: 3000 }),
  ]);

  if (validOrders.length === 0) {
    doc.setFillColor("#FFFFFF");
    doc.rect(0, 0, A6_WIDTH_MM, A6_HEIGHT_MM, "F");
    doc.setFont(fonts.bodyFamily, "bold");
    doc.setFontSize(10);
    doc.setTextColor("#0F2C59");
    doc.text("Conferência de Ativos", A6_WIDTH_MM / 2, 68, { align: "center" });
    doc.setFont(fonts.bodyFamily, "normal");
    doc.setFontSize(9);
    doc.setTextColor("#475569");
    doc.text("Nenhum pedido ativo para conferência.", A6_WIDTH_MM / 2, 75, { align: "center" });
  } else {
    validOrders.forEach((order, idx) => {
      const cid = String(order?.customerId || "").trim();
      const linkedCustomer = cid ? options.customersById?.[cid] || null : null;
      renderOrderA6PagesToDoc(
        doc,
        order,
        brand,
        { logo, isotipo },
        fonts.bodyFamily,
        idx > 0,
        linkedCustomer
      );
    });
  }

  const filename = buildActiveOrdersLabelFilename(companyId);
  const blob = doc.output("blob");
  return {
    doc,
    blob,
    filename,
    pageCount: doc.getNumberOfPages(),
  };
};

/**
 * Generates and downloads the batch A6 Active Orders Verification PDF using the exact
 * same official A6 (105 × 148 mm) template as Etiqueta A6.
 */
export const exportActiveOrdersVerificationPDF = async (
  orders: Order[],
  companyId: string,
  settings: Partial<SiteSettings> = {},
  options: ActiveOrdersVerificationPDFOptions = {}
): Promise<{ pageCount: number; filename: string; blob: Blob }> => {
  const { doc, blob, filename, pageCount } = await buildActiveOrdersVerificationPDF(
    orders,
    companyId,
    settings,
    options
  );
  doc.save(filename);
  return { pageCount, filename, blob };
};


