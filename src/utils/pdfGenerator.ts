import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import QRCode from "qrcode";
import { Order, SiteSettings } from "../types";
import { formatCurrency } from "../lib/currencyUtils";
import { formatOrderDateBR, safeFormat, safeFormatISO } from "../lib/dateUtils";
import { openExternalUrl } from "../lib/openExternal";
import { computeOrderItemTotals } from "./addons";
import { OFFICIAL_COMPANY_NAME } from "../config/company";
import {
  THERMAL_CONTENT_WIDTH_MM,
  THERMAL_PAPER_HEIGHT_MM,
  THERMAL_PAPER_WIDTH_MM,
  THERMAL_PIX_QR_SIZE_MM,
  THERMAL_SIDE_MARGIN_MM,
  THERMAL_VERTICAL_MARGIN_MM,
} from "./thermalPrint";
import {
  buildOrderQuoteFilename,
  buildOrderThermalFilename,
  collectItemCustomizationLines,
  resolveOrderCode,
  resolveOrderCreatedDateLabel,
  resolveOrderDeliveryInfo,
  resolveOrderFinancials,
  resolveOrderPaymentStatusInfo,
} from "./orderDocumentUtils";
import { isValidPixEmvPayload } from "./orderRules";
import { resolvePublicOrderObservations } from "./orderNotes";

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
      const fullPath = pathMod.join(process.cwd(), "public", "fonts", filename);
      const data = await fsMod.readFile(fullPath);
      if (data && data.byteLength > 0) {
        base64 = data.toString("base64");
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
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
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

  const primaryColor = settings?.theme_primary_color || "#0F2C59";
  const studioName = settings?.store_name || OFFICIAL_COMPANY_NAME;

  const dateStr = safeFormat(new Date(), "dd/MM/yyyy HH:mm");
  const user = config.userName || "Usuário Admin";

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
  settings: Partial<SiteSettings> = {}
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
  const clientName = String(order.customerName || "Cliente não informado").trim();
  const clientContact = String(order.contact || (order as any).customerPhone || "").trim();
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
      doc.text(line, i === 0 ? mainLeft + labelW : mainLeft + labelW, startY + i * 4.4);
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
  y = drawLabeledRow("Cliente", clientName, y);
  if (clientContact) {
    y = drawLabeledRow("Contato", clientContact, y);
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
    orderCustomParts.push(`Data do evento: ${safeFormatISO(order.customizationEventDate, "dd/MM/yyyy")}`);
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
  settings: Partial<SiteSettings> = {}
): Promise<{ blob: Blob; filename: string }> => {
  const { blob, filename } = await buildOrderQuotePDF(order, settings);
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
  settings: Partial<SiteSettings> = {}
): Promise<string> => {
  const { blob, filename } = await buildOrderQuotePDF(order, settings);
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
 * Generates a pure black-on-white 58 x 210 mm portrait thermal non-fiscal receipt PDF.
 * Outer margin: 0 mm | Side margins: 5 mm (48 mm useful width) | Vertical margin: 4 mm | Scale: 100%.
 * Typography: Helvetica (Arial equivalent) — body 10pt, titles 12pt bold, total 14pt bold, secondary >= 9pt.
 * QR Code: Rendered ONLY for a valid Mercado Pago PIX EMV payload (never tracking URLs) on unpaid orders.
 */
export const buildOrderThermalReceiptPDF = async (
  order: Order,
  settings: Partial<SiteSettings> = {},
  options: ThermalReceiptPDFOptions = {}
): Promise<{ doc: jsPDF; blob: Blob; filename: string; pageCount: number }> => {
  const pageWidth = THERMAL_PAPER_WIDTH_MM; // 58 mm
  const pageHeight = THERMAL_PAPER_HEIGHT_MM; // 210 mm
  const sideMargin = THERMAL_SIDE_MARGIN_MM; // 5 mm left & right
  const vertMargin = THERMAL_VERTICAL_MARGIN_MM; // 4 mm top & bottom
  const contentX = sideMargin;
  const contentRight = pageWidth - sideMargin; // 53 mm
  const contentWidth = THERMAL_CONTENT_WIDTH_MM; // 48 mm useful width
  const topY = vertMargin;
  const maxBottomY = pageHeight - vertMargin - 4.2; // reserves room for optional multi-page footer >= 9pt
  const centerX = pageWidth / 2;

  const copies: 1 | 2 = options.copies === 2 ? 2 : 1;
  const storeName = sanitizeThermalPdfText(settings.store_name || OFFICIAL_COMPANY_NAME).trim();
  const storePhone = sanitizeThermalPdfText(
    (settings as any)?.whatsapp_number ||
      (settings as any)?.store_phone ||
      (settings as any)?.store_whatsapp ||
      ""
  ).trim();
  const orderCode = sanitizeThermalPdfText(resolveOrderCode(order));
  const createdDateLabel = sanitizeThermalPdfText(resolveOrderCreatedDateLabel(order, true));
  const paymentInfo = resolveOrderPaymentStatusInfo(order);
  const deliveryInfo = resolveOrderDeliveryInfo(order);
  const financials = resolveOrderFinancials(order);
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
  const money = (value: number) => sanitizeThermalPdfText(formatCurrency(value));

  // Strictly render QR Code ONLY for valid unpaid Mercado Pago PIX EMV BR Code charges
  const isUnpaidOpenOrder =
    paymentInfo.tone !== "paid" &&
    financials.remainingAmount > 0.01 &&
    !Boolean((order as any)?.isInvestment) &&
    String((order as any)?.orderType || "").toLowerCase() !== "investment" &&
    String(order?.status || "").toLowerCase() !== "cancelled" &&
    String(order?.status || "").toLowerCase() !== "cancelado";

  const candidatePixPayload =
    typeof options.pixQrCode === "string" && isValidPixEmvPayload(options.pixQrCode)
      ? options.pixQrCode.trim()
      : null;

  let pixQrDataUrl: string | null = null;
  if (isUnpaidOpenOrder) {
    if (options.pixQrDataUrl && String(options.pixQrDataUrl).startsWith("data:image/")) {
      // Caller must only pass pixQrDataUrl produced from a validated PIX EMV payload
      pixQrDataUrl = options.pixQrDataUrl;
    } else if (candidatePixPayload) {
      try {
        pixQrDataUrl = await QRCode.toDataURL(candidatePixPayload, {
          width: 360,
          margin: 2,
          errorCorrectionLevel: "M",
          color: { dark: "#000000", light: "#FFFFFF" },
        });
      } catch {
        pixQrDataUrl = null;
      }
    }
  }
  const resolvedPixAmount =
    typeof options.pixAmount === "number" && Number.isFinite(options.pixAmount) && options.pixAmount > 0.01
      ? options.pixAmount
      : financials.remainingAmount;

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: [pageWidth, pageHeight],
    compress: true,
  });

  const applyMonochromeState = () => {
    doc.setTextColor(0, 0, 0);
    doc.setDrawColor(0, 0, 0);
    doc.setFillColor(255, 255, 255);
    doc.setFont("Helvetica", "normal");
  };

  const drawDashedDivider = (atY: number) => {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.35);
    doc.setLineDashPattern([1.2, 1.0], 0);
    doc.line(contentX, atY, contentRight, atY);
    doc.setLineDashPattern([], 0);
  };

  const drawSolidDivider = (atY: number, width = 0.4) => {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(width);
    doc.setLineDashPattern([], 0);
    doc.line(contentX, atY, contentRight, atY);
  };

  const pageCopyMeta: Array<{ copyIndex: number; pageInCopy: number }> = [];

  for (let copyIndex = 0; copyIndex < copies; copyIndex++) {
    let pageInCopy = 1;
    let y = topY;

    if (copyIndex > 0) {
      doc.addPage([pageWidth, pageHeight], "portrait");
    }
    pageCopyMeta.push({ copyIndex, pageInCopy });
    applyMonochromeState();

    const addContinuationPage = () => {
      doc.addPage([pageWidth, pageHeight], "portrait");
      pageInCopy += 1;
      pageCopyMeta.push({ copyIndex, pageInCopy });
      applyMonochromeState();
      y = topY;
      doc.setFont("Helvetica", "bold");
      doc.setFontSize(9);
      doc.text(sanitizeThermalPdfText(`#${orderCode} (cont.)`), contentX, y + 3.2);
      const contRight = copies === 2 ? `VIA ${copyIndex + 1}/2` : `PAG. ${pageInCopy}`;
      doc.text(contRight, contentRight, y + 3.2, { align: "right" });
      y += 4.5;
      drawDashedDivider(y);
      y += 2.2;
    };

    const ensureSpace = (neededMm: number) => {
      if (y + neededMm > maxBottomY) {
        addContinuationPage();
      }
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

      doc.setFont("Helvetica", style);
      doc.setFontSize(size);
      doc.setTextColor(0, 0, 0);

      const availW = Math.max(12, contentWidth - indent);
      const lines = doc.splitTextToSize(text, availW) as string[];
      for (const line of lines) {
        ensureSpace(lineHeight);
        const x =
          align === "center"
            ? centerX
            : align === "right"
              ? contentRight
              : contentX + indent;
        doc.text(line, x, y + lineHeight * 0.78, align === "left" ? undefined : { align });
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

      doc.setFont("Helvetica", valueStyle);
      doc.setFontSize(valueSize);
      const valueWidth = doc.getTextWidth(cleanValue);

      doc.setFont("Helvetica", style);
      doc.setFontSize(size);
      const labelSingleWidth = doc.getTextWidth(cleanLabel);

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

      ensureSpace(lineHeight);
      doc.setTextColor(0, 0, 0);
      doc.setFont("Helvetica", style);
      doc.setFontSize(size);
      doc.text(cleanLabel, contentX + indent, y + lineHeight * 0.78);
      doc.setFont("Helvetica", valueStyle);
      doc.setFontSize(valueSize);
      doc.text(cleanValue, contentRight, y + lineHeight * 0.78, { align: "right" });
      y += lineHeight;
    };

    // ------------------------------------------------------------------
    // HEADER
    // ------------------------------------------------------------------
    writeWrapped(storeName.toUpperCase(), {
      size: 12,
      style: "bold",
      lineHeight: 5.0,
      align: "center",
    });
    if (storePhone) {
      writeWrapped(storePhone, {
        size: 9,
        style: "normal",
        lineHeight: 3.9,
        align: "center",
      });
    }
    y += 1.2;
    const boxH = 6.4;
    ensureSpace(boxH + 5);
    doc.setLineWidth(0.45);
    doc.setDrawColor(0, 0, 0);
    doc.setLineDashPattern([], 0);
    doc.rect(contentX, y, contentWidth, boxH);
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(12);
    doc.text("RESUMO DO PEDIDO", centerX, y + 4.45, { align: "center" });
    y += boxH + 1.4;

    writeWrapped("DOCUMENTO SEM VALOR FISCAL", {
      size: 9,
      style: "normal",
      lineHeight: 3.8,
      align: "center",
    });
    if (copies === 2) {
      writeWrapped(copyIndex === 0 ? "VIA 1/2 - PRODUCAO" : "VIA 2/2 - CLIENTE", {
        size: 9,
        style: "bold",
        lineHeight: 3.9,
        align: "center",
      });
    }
    y += 1.2;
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
    // CUSTOMER
    // ------------------------------------------------------------------
    writeWrapped("CLIENTE", { size: 12, style: "bold", lineHeight: 4.8 });
    writeWrapped(String(order?.customerName || "Cliente"), {
      size: 10,
      style: "bold",
      lineHeight: 4.3,
    });
    const customerPhone = String(order?.contact || (order as any)?.customerPhone || "").trim();
    if (customerPhone) {
      writeWrapped(`TEL: ${customerPhone}`, { size: 10, style: "normal", lineHeight: 4.2 });
    }
    y += 1.2;
    drawDashedDivider(y);
    y += 2.2;

    // ------------------------------------------------------------------
    // ITEMS
    // ------------------------------------------------------------------
    ensureSpace(8);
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
          ensureSpace(9);
          drawDashedDivider(y);
          y += 2.0;
        } else {
          ensureSpace(8);
        }

        // Stack item name clearly so long descriptions wrap cleanly at 10pt bold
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

        for (const vLine of details.variationLines) {
          writeWrapped(`- ${vLine}`, {
            size: 9,
            style: "normal",
            lineHeight: 3.9,
            indent: 1.5,
          });
        }

        if (details.addonLines.length > 0) {
          ensureSpace(6);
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

        if (details.personalizationList.length > 0) {
          ensureSpace(6);
          writeWrapped(`Personalizacao (${details.personalizationList.length}):`, {
            size: 9,
            style: "bold",
            lineHeight: 3.9,
            indent: 1.5,
          });
          details.personalizationList.forEach((entry, pIdx) => {
            writeWrapped(`${pIdx + 1}. ${entry}`, {
              size: 9,
              style: "normal",
              lineHeight: 3.9,
              indent: 2,
            });
          });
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
      ensureSpace(9);
      writeWrapped("PERSONALIZACAO", { size: 12, style: "bold", lineHeight: 4.9 });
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
        writeWrapped(`Evento: ${order.customizationEventDate}`, { size: 10, lineHeight: 4.2 });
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
    ensureSpace(26);
    writeKeyValue("SUBTOTAL:", money(financials.subtotal), { size: 10, lineHeight: 4.3 });
    if (financials.discount > 0) {
      writeKeyValue("DESCONTO:", `- ${money(financials.discount)}`, { size: 10, lineHeight: 4.3 });
    }
    writeKeyValue(
      financials.isPickup ? "RETIRADA:" : "FRETE:",
      financials.isPickup
        ? financials.pickupFee > 0
          ? money(financials.pickupFee)
          : "GRATIS"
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
    y += 0.8;
    writeWrapped(`PAGAMENTO: ${paymentInfo.label}`, {
      size: 10,
      style: "bold",
      lineHeight: 4.3,
    });
    if (paymentInfo.tone === "partial" || financials.paidAmount > 0.01) {
      writeKeyValue("QUITADO:", money(financials.paidAmount), { size: 9, lineHeight: 3.9 });
    }
    if (financials.remainingAmount > 0.01) {
      writeKeyValue("A PAGAR:", money(financials.remainingAmount), {
        size: 10,
        style: "bold",
        lineHeight: 4.3,
      });
    }
    y += 1.2;
    drawDashedDivider(y);
    y += 2.2;

    // ------------------------------------------------------------------
    // DELIVERY / PICKUP FORECAST
    // ------------------------------------------------------------------
    ensureSpace(16);
    writeWrapped(deliveryInfo.isPickup ? "RETIRADA" : "ENTREGA / ENVIO", {
      size: 12,
      style: "bold",
      lineHeight: 4.9,
    });
    writeWrapped(deliveryInfo.typeLabel, { size: 10, lineHeight: 4.2 });
    if (deliveryInfo.productionLeadTimeLabel) {
      writeWrapped(`Producao: ${deliveryInfo.productionLeadTimeLabel}`, {
        size: 9,
        lineHeight: 3.9,
      });
    }
    writeWrapped(`Previsao: ${deliveryInfo.forecastLabel}`, {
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
    const obsText = resolvePublicOrderObservations(order);
    if (obsText) {
      ensureSpace(9);
      writeWrapped("OBSERVACOES", { size: 12, style: "bold", lineHeight: 4.9 });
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
    // PIX PAYMENT QR CODE (strictly valid MP PIX only; atomic block) & FOOTER
    // ------------------------------------------------------------------
    const qrSize = THERMAL_PIX_QR_SIZE_MM; // 30 x 30 mm centered inside 48 mm area
    const footerText = sanitizeThermalPdfText(
      settings.receipt_footer || "Obrigado pela preferencia!"
    ).trim();
    doc.setFont("Helvetica", "normal");
    doc.setFontSize(9);
    const footerLines = doc.splitTextToSize(footerText, contentWidth) as string[];
    const pixBlockHeight = pixQrDataUrl ? qrSize + 12.5 : 0;
    const footerBlockHeight = footerLines.length * 3.9 + 7.5;

    ensureSpace(pixBlockHeight + footerBlockHeight);

    if (pixQrDataUrl) {
      y += 1.0;
      const qrX = (pageWidth - qrSize) / 2;
      doc.setFillColor(255, 255, 255);
      doc.rect(qrX, y, qrSize, qrSize, "F");
      doc.addImage(pixQrDataUrl, "PNG", qrX, y, qrSize, qrSize);
      y += qrSize + 2.0;

      doc.setTextColor(0, 0, 0);
      doc.setFont("Helvetica", "bold");
      doc.setFontSize(11);
      doc.text("PAGUE VIA PIX", centerX, y + 3.4, { align: "center" });
      y += 4.6;

      doc.setFont("Helvetica", "bold");
      doc.setFontSize(10);
      doc.text(`Valor: ${money(resolvedPixAmount)}`, centerX, y + 3.2, { align: "center" });
      y += 5.0;

      drawDashedDivider(y);
      y += 2.0;
    }

    doc.setTextColor(0, 0, 0);
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(10);
    doc.text(`#${orderCode}`, centerX, y + 3.3, { align: "center" });
    y += 4.6;

    doc.setFont("Helvetica", "normal");
    doc.setFontSize(9);
    for (const fLine of footerLines) {
      doc.text(fLine, centerX, y + 3.0, { align: "center" });
      y += 3.9;
    }
  }

  // Stamp total pages per copy ONLY on multi-page copies (>= 9pt, pure black)
  const pagesPerCopy = new Map<number, number>();
  for (const meta of pageCopyMeta) {
    pagesPerCopy.set(meta.copyIndex, Math.max(pagesPerCopy.get(meta.copyIndex) || 0, meta.pageInCopy));
  }
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    const meta = pageCopyMeta[p - 1];
    const copyTotal = meta ? pagesPerCopy.get(meta.copyIndex) || 1 : 1;
    if (copyTotal > 1) {
      doc.setPage(p);
      doc.setFont("Helvetica", "normal");
      doc.setFontSize(9);
      doc.setTextColor(0, 0, 0);
      doc.text(
        `Pag. ${meta.pageInCopy}/${copyTotal}`,
        contentRight,
        pageHeight - vertMargin - 0.3,
        { align: "right" }
      );
    }
  }

  const blob = doc.output("blob");
  const filename = buildOrderThermalFilename(order);
  return { doc, blob, filename, pageCount: totalPages };
};

/**
 * Generates and downloads the monochrome 58 x 210 mm thermal receipt PDF.
 */
export const exportOrderThermalReceiptPDF = async (
  order: Order,
  settings: Partial<SiteSettings> = {},
  options: ThermalReceiptPDFOptions = {}
): Promise<{ blob: Blob; filename: string; pageCount: number }> => {
  const { blob, filename, pageCount } = await buildOrderThermalReceiptPDF(order, settings, options);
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
  return { blob, filename, pageCount };
};

/**
 * Opens the monochrome 58 x 210 mm thermal receipt PDF in a new browser tab for preview / printing.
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
  doc.text(`${OFFICIAL_COMPANY_NAME} | Filtro Ativo: ${orders.length} pedidos listados`, 15, y);
  doc.text(`Data: ${safeFormat(new Date(), "dd/MM/yyyy HH:mm")}`, 195, y, { align: "right" });
  y += 8;

  autoTable(doc, {
    startY: y,
    head: [["CÓDIGO", "CLIENTE", "STATUS", "LOGÍSTICA", "TOTAL"]],
    body: orders.map((order) => [
      resolveOrderCode(order),
      String(order.customerName || "Cliente").trim(),
      resolveOrderPaymentStatusInfo(order).shortLabel,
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

// Keep existing export name working cleanly for Active Orders verification labels
export const exportActiveOrdersVerificationPDF = (orders: Order[], companyId: string) => {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const validOrders = Array.isArray(orders) ? orders : [];
  if (validOrders.length === 0) {
    doc.setFont("Helvetica", "normal");
    doc.setFontSize(12);
    doc.text("Nenhum pedido ativo para conferência.", 20, 30);
  } else {
    autoTable(doc, {
      startY: 16,
      head: [["CÓDIGO", "CLIENTE", "ENTREGA", "ITENS", "STATUS"]],
      body: validOrders.map((order) => {
        const itemsText = (Array.isArray(order.items) ? order.items : [])
          .map((it: any) => `${Math.max(1, Number(it?.quantity) || 1)}x ${String(it?.product_name || "Item").trim()}`)
          .join("\n");
        return [
          resolveOrderCode(order),
          String(order.customerName || "Cliente").trim(),
          resolveOrderDeliveryInfo(order).forecastLabel,
          itemsText || "—",
          String(order.status || "Ativo").toUpperCase(),
        ];
      }),
      theme: "grid",
      headStyles: { fillColor: "#0F2C59", textColor: "#FFFFFF", fontSize: 8 },
      bodyStyles: { textColor: "#1B2537", fontSize: 7.5 },
      margin: { left: 12, right: 12, top: 14, bottom: 14 },
    });
  }

  const blob = doc.output("blob");
  const filename = `Conferencia_Pedidos_Ativos_${companyId || "Geral"}.pdf`;
  const url = URL.createObjectURL(blob);
  openExternalUrl(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

export interface OrderLabelUnit {
  productName: string;
  quantity: number;
  unitLabel?: string;
}

export interface OrderLabelPdfOptions {
  heightMm?: number;
  units?: OrderLabelUnit[];
}

export const buildOrderLabelPDF = async (
  order: Partial<Order>,
  settings: Partial<SiteSettings>,
  options: OrderLabelPdfOptions = {}
): Promise<{ doc: jsPDF; filename: string; pageCount: number }> => {
  const widthMm = THERMAL_PAPER_WIDTH_MM; // 58 mm
  const heightMm = Math.min(180, Math.max(30, Math.round(Number(options.heightMm) || 70)));
  const padX = THERMAL_SIDE_MARGIN_MM; // 5 mm left & right -> 48 mm useful width
  const padY = 3;
  const contentW = THERMAL_CONTENT_WIDTH_MM; // 48 mm
  const centerX = widthMm / 2;
  const maxY = heightMm - padY;

  const orientation: "portrait" | "landscape" = widthMm > heightMm ? "landscape" : "portrait";

  const doc = new jsPDF({
    orientation,
    unit: "mm",
    format: [widthMm, heightMm],
    compress: true,
  });

  const orderCode = sanitizeThermalPdfText(resolveOrderCode(order));
  const customerName = sanitizeThermalPdfText(String(order.customerName || "Cliente").trim());
  const dueDateLabel = sanitizeThermalPdfText(formatOrderDateBR(order.deliveryDate) || "A combinar");

  const logoAsset = await loadImageAsDataUrl(settings.store_logo);

  const rawItems = Array.isArray(order.items) ? order.items : [];
  const labelUnits: OrderLabelUnit[] =
    options.units && options.units.length > 0
      ? options.units
      : rawItems.length > 0
      ? rawItems.map((it: any) => ({
          productName: String(it?.product_name || it?.name || "Produto").trim(),
          quantity: Math.max(1, Number(it?.quantity) || 1),
          unitLabel:
            Array.isArray(it?.personalizationList) && it.personalizationList.length > 0
              ? `Pers.: ${it.personalizationList.filter(Boolean).slice(0, 2).join(", ")}`
              : undefined,
        }))
      : [{ productName: "Pedido", quantity: 1 }];

  // Independent identification label: NO financial values, NO QR Code, pure black on white
  labelUnits.forEach((unit, idx) => {
    if (idx > 0) doc.addPage([widthMm, heightMm], orientation);

    let y = padY;
    const isCompact = heightMm <= 45;

    const addLabelContinuation = () => {
      doc.addPage([widthMm, heightMm], orientation);
      y = padY;
      doc.setTextColor(0, 0, 0);
      doc.setFont("Helvetica", "bold");
      doc.setFontSize(9);
      doc.text(`#${orderCode} (cont.)`, centerX, y + 3.2, { align: "center" });
      y += 4.6;
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.35);
      doc.line(padX, y, widthMm - padX, y);
      y += 2.0;
    };

    const ensureLabelSpace = (neededMm: number) => {
      if (y + neededMm > maxY) {
        addLabelContinuation();
      }
    };

    // 1. Logo or Store Name (centered in 48 mm area)
    if (logoAsset) {
      try {
        const maxH = isCompact ? 6.5 : 10;
        const maxW = Math.min(36, contentW);
        let lw = maxW;
        let lh = lw / (logoAsset.aspectRatio || 1);
        if (lh > maxH) {
          lh = maxH;
          lw = lh * (logoAsset.aspectRatio || 1);
        }
        doc.addImage(logoAsset.dataUrl, logoAsset.format, centerX - lw / 2, y, lw, lh);
        y += lh + 1.6;
      } catch {
        y += 0.5;
      }
    } else {
      doc.setFont("Helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(0, 0, 0);
      const storeLines = doc.splitTextToSize(
        sanitizeThermalPdfText(settings.store_name || OFFICIAL_COMPANY_NAME).toUpperCase(),
        contentW
      ) as string[];
      storeLines.forEach((line) => {
        ensureLabelSpace(3.8);
        doc.text(line, centerX, y + 3.0, { align: "center" });
        y += 3.8;
      });
      y += 0.8;
    }

    // Divider
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.4);
    doc.line(padX, y, widthMm - padX, y);
    y += 1.6;

    // 2. Order Code (12–14pt bold centered)
    ensureLabelSpace(6.0);
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(isCompact ? 12 : 14);
    doc.setTextColor(0, 0, 0);
    doc.text(`#${orderCode}`, centerX, y + (isCompact ? 4.1 : 4.7), { align: "center" });
    y += isCompact ? 5.2 : 6.2;

    // Helper for wrapped label text (>= 9pt pure black)
    const writeLabelText = (text: string, size: number, style: "normal" | "bold", gapAfter = 1.0) => {
      const safeSize = Math.max(9, size);
      const lineH = safeSize * 0.41;
      doc.setFont("Helvetica", style);
      doc.setFontSize(safeSize);
      doc.setTextColor(0, 0, 0);
      const lines = doc.splitTextToSize(sanitizeThermalPdfText(text), contentW) as string[];
      for (const line of lines) {
        ensureLabelSpace(lineH);
        doc.text(line, centerX, y + lineH * 0.78, { align: "center" });
        y += lineH;
      }
      y += gapAfter;
    };

    // 3. Customer Name (10pt bold centered)
    writeLabelText(customerName, 10, "bold", isCompact ? 0.8 : 1.3);

    // 4. Product & Quantity (10pt centered)
    const cleanProd = sanitizeThermalPdfText(unit.productName);
    writeLabelText(`${unit.quantity}x ${cleanProd}`, 10, "normal", isCompact ? 0.6 : 1.1);

    // 5. Unit Identification / Personalization (9pt bold centered)
    if (unit.unitLabel) {
      writeLabelText(unit.unitLabel, 9, "bold", isCompact ? 0.6 : 1.1);
    } else if (labelUnits.length > 1) {
      writeLabelText(`Unidade ${idx + 1}/${labelUnits.length}`, 9, "bold", isCompact ? 0.6 : 1.1);
    }

    // 6. Due Date (10pt bold centered)
    writeLabelText(`Prazo: ${dueDateLabel}`, 10, "bold", 0);
  });

  const safeCode = orderCode.replace(/[^A-Z0-9_-]/g, "_");
  return {
    doc,
    filename: `Etiqueta_58mm_Pedido_${safeCode}.pdf`,
    pageCount: doc.getNumberOfPages(),
  };
};

export const exportOrderLabelPDF = async (
  order: Partial<Order>,
  settings: Partial<SiteSettings>,
  options: OrderLabelPdfOptions = {}
): Promise<{ pageCount: number }> => {
  const { doc, filename, pageCount } = await buildOrderLabelPDF(order, settings, options);
  doc.save(filename);
  return { pageCount };
};

