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
  THERMAL_INNER_MARGIN_MM,
  THERMAL_PAPER_HEIGHT_MM,
  THERMAL_PAPER_WIDTH_MM,
} from "./thermalPrint";
import {
  buildOrderQrPayload,
  buildOrderQuoteFilename,
  buildOrderThermalFilename,
  collectItemCustomizationLines,
  resolveOrderCode,
  resolveOrderCreatedDateLabel,
  resolveOrderDeliveryInfo,
  resolveOrderFinancials,
  resolveOrderPaymentStatusInfo,
  resolveOrderProductCode,
} from "./orderDocumentUtils";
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

/**
 * Loads an image URL as a canvas PNG/JPEG DataURL safely (never throws, times out cleanly on CORS issues).
 */
async function loadImageAsDataUrl(
  url?: string,
  timeoutMs = 2500
): Promise<LoadedLogoAsset | null> {
  const cleanUrl = String(url || "").trim();
  if (!cleanUrl || typeof window === "undefined" || typeof document === "undefined") {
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
    img.crossOrigin = "anonymous";
    img.referrerPolicy = "no-referrer";

    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          done(null);
          return;
        }
        const maxDim = 360;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          done(null);
          return;
        }
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/png");
        done({ dataUrl, format: "PNG", aspectRatio: w / h });
      } catch {
        // Canvas tainted by CORS — gracefully fall back to text monogram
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

/**
 * Core commercial A4 quote PDF builder ("ORÇAMENTO — DOCUMENTO SEM VALOR FISCAL").
 * Invoice-like structured layout with white background, hairline borders, zero fictional fiscal fields,
 * automatic multi-page wrapping, safe legacy compatibility, and resilient logo loading.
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
  const marginX = 12;
  const contentWidth = pageWidth - marginX * 2; // 186mm
  const rightX = pageWidth - marginX;

  const storeName = String(settings.store_name || OFFICIAL_COMPANY_NAME).trim();
  const orderCode = resolveOrderCode(order);
  const emittedAt = safeFormat(new Date(), "dd/MM/yyyy HH:mm");
  const orderCreatedAt = resolveOrderCreatedDateLabel(order, true);
  const financials = resolveOrderFinancials(order);
  const deliveryInfo = resolveOrderDeliveryInfo(order);
  const paymentInfo = resolveOrderPaymentStatusInfo(order);
  const safeItems = Array.isArray(order?.items) ? order.items : [];

  const logoAsset = await loadImageAsDataUrl(settings.store_logo);

  const navy = "#0F2C59";
  const gold = "#A88334";
  const textDark = "#1B2537";
  const textMuted = "#526075";
  const borderHair = "#CBD5E1";
  const softFill = "#F8FAFC";

  let y = 12;

  // =========================================================================
  // 1. CABEÇALHO COMERCIAL (Moldura fina estilo nota comercial — SEM valor fiscal)
  // =========================================================================
  const headerBoxHeight = 31;
  doc.setDrawColor(borderHair);
  doc.setLineWidth(0.35);
  doc.setFillColor("#FFFFFF");
  doc.rect(marginX, y, contentWidth, headerBoxHeight, "FD");

  // Top subtle accent line
  doc.setFillColor(navy);
  doc.rect(marginX, y, contentWidth, 1.4, "F");

  // Right identification panel divider
  const rightPanelW = 66;
  const rightPanelX = rightX - rightPanelW;
  doc.setDrawColor(borderHair);
  doc.line(rightPanelX, y + 1.4, rightPanelX, y + headerBoxHeight);

  // Left: Exclusively PNG logo from Settings (without duplicating brand name text)
  let companyTextX = marginX + 4;
  if (logoAsset) {
    try {
      const maxLogoH = 22;
      const maxLogoW = 54;
      let lw = maxLogoW;
      let lh = lw / (logoAsset.aspectRatio || 1);
      if (lh > maxLogoH) {
        lh = maxLogoH;
        lw = lh * (logoAsset.aspectRatio || 1);
      }
      doc.addImage(
        logoAsset.dataUrl,
        logoAsset.format,
        marginX + 4,
        y + (headerBoxHeight - lh) / 2 + 0.5,
        lw,
        lh
      );
      companyTextX = marginX + 4 + lw + 5;
    } catch {
      companyTextX = marginX + 4;
    }
  }

  const maxCompanyTextW = Math.max(20, rightPanelX - companyTextX - 3);
  let compY = y + 9;
  if (!logoAsset) {
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(navy);
    const storeLines = doc.splitTextToSize(storeName.toUpperCase(), maxCompanyTextW);
    doc.text(storeLines.slice(0, 2), companyTextX, y + 8.5);
    compY = y + 8.5 + Math.min(storeLines.length, 2) * 4.2 + 0.8;
  }

  doc.setFont("Helvetica", "normal");
  doc.setFontSize(7.4);
  doc.setTextColor(textMuted);

  const companyMetaLines: string[] = [];
  if ((settings as any).store_cnpj) {
    companyMetaLines.push(`CNPJ: ${String((settings as any).store_cnpj).trim()}`);
  }
  if (settings.store_address) {
    companyMetaLines.push(String(settings.store_address).replace(/\s+/g, " ").trim());
  }
  if (settings.store_contact) {
    companyMetaLines.push(`Contato: ${String(settings.store_contact).trim()}`);
  }
  if ((settings as any).store_email) {
    companyMetaLines.push(String((settings as any).store_email).trim());
  }
  if (companyMetaLines.length > 0) {
    const startMetaY = logoAsset
      ? y + Math.max(8, (headerBoxHeight - Math.min(companyMetaLines.length, 4) * 3.8) / 2 + 2.5)
      : compY;
    let metaY = startMetaY;
    for (const line of companyMetaLines.slice(0, 4)) {
      const wrapped = doc.splitTextToSize(line, maxCompanyTextW);
      for (const part of wrapped.slice(0, 1)) {
        if (metaY < y + headerBoxHeight - 1.5) {
          doc.text(part, companyTextX, metaY);
          metaY += 3.8;
        }
      }
    }
  }

  // Right panel: ORÇAMENTO — DOCUMENTO SEM VALOR FISCAL
  const rpCenterX = rightPanelX + rightPanelW / 2;
  doc.setFont("Helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(navy);
  doc.text("ORÇAMENTO", rpCenterX, y + 8, { align: "center" });

  doc.setFont("Helvetica", "bold");
  doc.setFontSize(6.6);
  doc.setTextColor(gold);
  doc.text("DOCUMENTO SEM VALOR FISCAL", rpCenterX, y + 12, { align: "center" });

  doc.setDrawColor("#E2E8F0");
  doc.line(rightPanelX + 4, y + 14, rightX - 4, y + 14);

  doc.setFont("Helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(textDark);
  doc.text(`PEDIDO: #${orderCode}`, rpCenterX, y + 19.5, { align: "center" });

  doc.setFont("Helvetica", "normal");
  doc.setFontSize(7.2);
  doc.setTextColor(textMuted);
  doc.text(`Data do pedido: ${orderCreatedAt}`, rpCenterX, y + 24, { align: "center" });
  doc.text(`Emissão do PDF: ${emittedAt}`, rpCenterX, y + 27.6, { align: "center" });

  y += headerBoxHeight + 4;

  // =========================================================================
  // 2. DADOS DO CLIENTE & CONDIÇÕES DO PEDIDO
  // =========================================================================
  const leftColW = contentWidth * 0.54;
  const rightColW = contentWidth - leftColW;

  const clientName = String(order.customerName || "Cliente não informado").trim();
  const clientDoc = String(order.customerCpfCnpj || "Não informado").trim();
  const clientContact = String(order.contact || "Não informado").trim();
  const clientEmail = String(order.customerEmail || "").trim();
  const addressText = deliveryInfo.isPickup
    ? "Retirada no ateliê"
    : deliveryInfo.addressLine || "Endereço não informado";

  const leftInfoLines = [
    `Cliente: ${clientName}`,
    `CPF/CNPJ: ${clientDoc}   |   Contato: ${clientContact}`,
    ...(clientEmail ? [`E-mail: ${clientEmail}`] : []),
    `Endereço: ${addressText}`,
  ];
  const rightInfoLines = [
    `Modalidade: ${deliveryInfo.typeLabel}`,
    ...(deliveryInfo.productionLeadTimeLabel
      ? [`Prazo de produção: ${deliveryInfo.productionLeadTimeLabel}`]
      : []),
    `${deliveryInfo.isPickup ? "Retirada agendada" : "Prazo / Entrega"}: ${deliveryInfo.forecastLabel}`,
    `Situação do pagamento: ${paymentInfo.label}`,
    ...(order.paymentMethod ? [`Forma de pagamento: ${String(order.paymentMethod).toUpperCase()}`] : []),
  ];

  doc.setFontSize(7.8);
  const leftWrapped = leftInfoLines.flatMap((line) => doc.splitTextToSize(line, leftColW - 6));
  const rightWrapped = rightInfoLines.flatMap((line) => doc.splitTextToSize(line, rightColW - 6));
  const infoBodyLines = Math.max(leftWrapped.length, rightWrapped.length);
  const infoBoxH = Math.max(22, 9 + infoBodyLines * 4.0);

  doc.setDrawColor(borderHair);
  doc.setLineWidth(0.3);
  doc.rect(marginX, y, contentWidth, infoBoxH);
  doc.line(marginX + leftColW, y, marginX + leftColW, y + infoBoxH);

  // Sub-header bar
  doc.setFillColor(softFill);
  doc.rect(marginX, y, contentWidth, 6, "F");
  doc.line(marginX, y + 6, rightX, y + 6);
  doc.line(marginX + leftColW, y, marginX + leftColW, y + 6);

  doc.setFont("Helvetica", "bold");
  doc.setFontSize(7.2);
  doc.setTextColor(navy);
  doc.text("DADOS DO CLIENTE", marginX + 3, y + 4.1);
  doc.text("ENTREGA E PAGAMENTO", marginX + leftColW + 3, y + 4.1);

  doc.setFont("Helvetica", "normal");
  doc.setFontSize(7.8);
  doc.setTextColor(textDark);
  let ly = y + 10.2;
  for (const line of leftWrapped) {
    doc.text(line, marginX + 3, ly);
    ly += 4.0;
  }

  let ry = y + 10.2;
  for (const line of rightWrapped) {
    doc.text(line, marginX + leftColW + 3, ry);
    ry += 4.0;
  }

  y += infoBoxH + 4;

  // =========================================================================
  // 3. TABELA DE PRODUTOS (autoTable v5 — paginação segura e texto completo)
  // =========================================================================
  const tableRows: Array<[string, string, string, string, string]> = [];

  if (safeItems.length === 0) {
    tableRows.push(["—", "Nenhum item registrado neste pedido.", "0", formatCurrency(0), formatCurrency(0)]);
  } else {
    safeItems.forEach((item: any, idx: number) => {
      const totals = computeOrderItemTotals(item);
      const prodCode = resolveOrderProductCode(item, idx);
      const prodName = String(item?.product_name || item?.title || "Produto personalizado").trim();
      const details = collectItemCustomizationLines(item);

      const descParts: string[] = [prodName];
      for (const vLine of details.variationLines) {
        descParts.push(`• ${vLine}`);
      }
      if (details.addonLines.length > 0) {
        descParts.push("Adicionais:");
        for (const ad of details.addonLines) {
          descParts.push(`  + ${ad.label} (${formatCurrency(ad.value)})`);
        }
      }
      if (details.personalizationList.length > 0) {
        descParts.push(`Personalizações (${details.personalizationList.length}/${details.qty}):`);
        details.personalizationList.forEach((entry, pIdx) => {
          descParts.push(`  ${pIdx + 1}. ${entry}`);
        });
      }

      tableRows.push([
        prodCode,
        descParts.join("\n"),
        String(totals.itemQty),
        formatCurrency(totals.baseUnitPrice),
        formatCurrency(totals.totalItem),
      ]);
    });
  }

  // Order-level customization row if present
  const orderCustomParts: string[] = [];
  if (order.customizationName) orderCustomParts.push(`Nome: ${order.customizationName}`);
  if (order.customizationTheme) orderCustomParts.push(`Tema: ${order.customizationTheme}`);
  if (order.customizationColors) orderCustomParts.push(`Cores: ${order.customizationColors}`);
  if (order.customizationEventDate) {
    orderCustomParts.push(`Data do evento: ${safeFormatISO(order.customizationEventDate, "dd/MM/yyyy")}`);
  }
  if (order.customizationArtText) orderCustomParts.push(`Texto/Arte: ${order.customizationArtText}`);
  if (order.customizationNotes) orderCustomParts.push(`Notas: ${order.customizationNotes}`);

  autoTable(doc, {
    startY: y,
    head: [["CÓDIGO", "DESCRIÇÃO / PERSONALIZAÇÕES / ADICIONAIS", "QTD", "VLR. UNIT.", "SUBTOTAL"]],
    body: tableRows,
    theme: "grid",
    showHead: "everyPage",
    rowPageBreak: "auto",
    margin: { left: marginX, right: marginX, top: 14, bottom: 18 },
    styles: {
      font: "helvetica",
      fontSize: 7.7,
      cellPadding: 2.5,
      textColor: [27, 37, 55],
      lineColor: [203, 213, 225],
      lineWidth: 0.25,
      valign: "top",
      overflow: "linebreak",
    },
    headStyles: {
      fillColor: [15, 44, 89],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 7.3,
      cellPadding: 2.6,
      halign: "left",
    },
    columnStyles: {
      0: { cellWidth: 22, halign: "center", fontStyle: "bold" },
      1: { cellWidth: 102, halign: "left" },
      2: { cellWidth: 14, halign: "center" },
      3: { cellWidth: 24, halign: "right" },
      4: { cellWidth: 24, halign: "right", fontStyle: "bold" },
    },
    alternateRowStyles: {
      fillColor: [250, 251, 252],
    },
    didParseCell: (data) => {
      if (data.section === "head") {
        if (data.column.index === 0 || data.column.index === 2) data.cell.styles.halign = "center";
        if (data.column.index === 3 || data.column.index === 4) data.cell.styles.halign = "right";
      }
    },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 20) + 4;

  // Order-level customization box (if any)
  if (orderCustomParts.length > 0) {
    doc.setFont("Helvetica", "normal");
    doc.setFontSize(7.6);
    const customWrapped = doc.splitTextToSize(orderCustomParts.join("  |  "), contentWidth - 6);
    const customH = Math.max(12, 8 + customWrapped.length * 3.8);
    if (y + customH > pageHeight - 24) {
      doc.addPage();
      y = 14;
    }
    doc.setDrawColor(borderHair);
    doc.setLineWidth(0.25);
    doc.rect(marginX, y, contentWidth, customH);
    doc.setFillColor(softFill);
    doc.rect(marginX, y, contentWidth, 5.2, "F");
    doc.line(marginX, y + 5.2, rightX, y + 5.2);
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(navy);
    doc.text("PERSONALIZAÇÃO GERAL DO PEDIDO", marginX + 3, y + 3.6);
    doc.setFont("Helvetica", "normal");
    doc.setFontSize(7.6);
    doc.setTextColor(textDark);
    doc.text(customWrapped, marginX + 3, y + 9);
    y += customH + 4;
  }

  // =========================================================================
  // 4. INFORMAÇÃO NÃO FISCAL + RESUMO FINANCEIRO (sem bloco de observações internas)
  // =========================================================================
  const infoNoticeW = contentWidth - 82;
  const totalsBoxW = 78;
  const totalsBoxX = rightX - totalsBoxW;

  const summaryRows: Array<{ label: string; value: string; color?: string; bold?: boolean }> = [
    { label: "Subtotal", value: formatCurrency(financials.subtotal) },
  ];
  if (financials.discount > 0) {
    summaryRows.push({
      label: "Desconto",
      value: `-${formatCurrency(financials.discount)}`,
      color: "#9F1239",
    });
  }
  if (financials.isPickup) {
    summaryRows.push({
      label: "Taxa de retirada",
      value: formatCurrency(financials.pickupFee),
    });
  } else {
    summaryRows.push({
      label: "Frete",
      value: formatCurrency(financials.shipping),
    });
  }
  if (financials.paidAmount > 0 && financials.remainingAmount > 0.01) {
    summaryRows.push({
      label: "Valor quitado (legado)",
      value: formatCurrency(financials.paidAmount),
      color: "#15803D",
    });
    summaryRows.push({
      label: "Valor restante",
      value: formatCurrency(financials.remainingAmount),
      color: "#BE123C",
      bold: true,
    });
  }

  const totalsHeight = Math.max(30, 12 + summaryRows.length * 5.2 + 10);
  const bottomBlockH = totalsHeight;

  if (y + bottomBlockH + 16 > pageHeight - 16) {
    doc.addPage();
    y = 14;
  }

  // Left: Clean Non-Fiscal Commercial Notice (no internal notes)
  doc.setDrawColor(borderHair);
  doc.setLineWidth(0.3);
  doc.rect(marginX, y, infoNoticeW, bottomBlockH);
  doc.setFillColor(softFill);
  doc.rect(marginX, y, infoNoticeW, 5.8, "F");
  doc.line(marginX, y + 5.8, marginX + infoNoticeW, y + 5.8);

  doc.setFont("Helvetica", "bold");
  doc.setFontSize(7.1);
  doc.setTextColor(navy);
  doc.text("DOCUMENTO SEM VALOR FISCAL", marginX + 3, y + 4);

  const legalNoticeLines = [
    "Este orçamento é um documento comercial sem valor fiscal.",
    "A produção é iniciada após confirmação do pagamento conforme o prazo informado.",
    ...(settings.receipt_footer && String(settings.receipt_footer).trim()
      ? [String(settings.receipt_footer).trim()]
      : []),
  ];
  doc.setFont("Helvetica", "normal");
  doc.setFontSize(7.4);
  doc.setTextColor(textMuted);
  const noticeWrapped = legalNoticeLines.flatMap((line) =>
    doc.splitTextToSize(line, infoNoticeW - 6)
  );
  let ny = y + 10.2;
  for (const line of noticeWrapped) {
    if (ny < y + bottomBlockH - 2) {
      doc.text(line, marginX + 3, ny);
      ny += 3.9;
    }
  }

  // Right: Totals summary
  doc.setDrawColor(borderHair);
  doc.setLineWidth(0.3);
  doc.rect(totalsBoxX, y, totalsBoxW, bottomBlockH);
  doc.setFillColor(softFill);
  doc.rect(totalsBoxX, y, totalsBoxW, 5.8, "F");
  doc.line(totalsBoxX, y + 5.8, rightX, y + 5.8);

  doc.setFont("Helvetica", "bold");
  doc.setFontSize(7.1);
  doc.setTextColor(navy);
  doc.text("RESUMO FINANCEIRO", totalsBoxX + 3, y + 4);

  let ty = y + 10.8;
  for (const row of summaryRows) {
    doc.setFont("Helvetica", row.bold ? "bold" : "normal");
    doc.setFontSize(8);
    doc.setTextColor(row.color || textDark);
    doc.text(row.label, totalsBoxX + 3, ty);
    doc.text(row.value, rightX - 3, ty, { align: "right" });
    ty += 5.2;
  }

  // Total footer bar inside totals box
  const totalBarY = y + bottomBlockH - 9.5;
  doc.setFillColor(navy);
  doc.rect(totalsBoxX, totalBarY, totalsBoxW, 9.5, "F");
  doc.setFont("Helvetica", "bold");
  doc.setFontSize(8.2);
  doc.setTextColor("#FFFFFF");
  doc.text("TOTAL FINAL", totalsBoxX + 3, totalBarY + 6);
  doc.setFontSize(10);
  doc.setTextColor("#D4AF37");
  doc.text(formatCurrency(financials.total), rightX - 3, totalBarY + 6.1, { align: "right" });

  // =========================================================================
  // 5. RODAPÉ PAGINADO EM TODAS AS PÁGINAS
  // =========================================================================
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor("#E2E8F0");
    doc.setLineWidth(0.25);
    doc.line(marginX, pageHeight - 12, rightX, pageHeight - 12);
    doc.setFont("Helvetica", "normal");
    doc.setFontSize(7.2);
    doc.setTextColor("#64748B");
    doc.text(
      `ORÇAMENTO — DOCUMENTO SEM VALOR FISCAL  ·  ${storeName}  ·  Pedido #${orderCode}`,
      marginX,
      pageHeight - 7.5
    );
    doc.text(`Página ${p} de ${totalPages}`, rightX, pageHeight - 7.5, { align: "right" });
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
  qrDataUrl?: string | null;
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
 * Generates a monochrome 58 x 210 mm portrait thermal summary PDF.
 * Outer margin: 0 mm | Inner margin: 2 mm | Scale: 100% | Automatic multi-page overflow.
 */
export const buildOrderThermalReceiptPDF = async (
  order: Order,
  settings: Partial<SiteSettings> = {},
  options: ThermalReceiptPDFOptions = {}
): Promise<{ doc: jsPDF; blob: Blob; filename: string; pageCount: number }> => {
  const pageWidth = THERMAL_PAPER_WIDTH_MM; // 58 mm
  const pageHeight = THERMAL_PAPER_HEIGHT_MM; // 210 mm
  const margin = THERMAL_INNER_MARGIN_MM; // 2 mm inner margin (0 mm outer page margin)
  const contentX = margin;
  const contentRight = pageWidth - margin; // 56 mm
  const contentWidth = pageWidth - margin * 2; // 54 mm
  const topY = margin;
  const maxBottomY = pageHeight - margin - 2.2; // keeps content + optional page indicator strictly inside 2mm safe area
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

  // Ensure pure black-on-white QR code (uses provided dataURL when already generated)
  let qrDataUrl = options.qrDataUrl ?? null;
  if (!qrDataUrl) {
    try {
      const payload = buildOrderQrPayload(order) || orderCode;
      qrDataUrl = await QRCode.toDataURL(payload, {
        width: 240,
        margin: 1,
        errorCorrectionLevel: "M",
        color: { dark: "#000000", light: "#FFFFFF" },
      });
    } catch {
      qrDataUrl = null;
    }
  }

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
    doc.setFont("Courier", "normal");
  };

  const drawDashedDivider = (atY: number) => {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.2);
    doc.setLineDashPattern([1, 0.8], 0);
    doc.line(contentX, atY, contentRight, atY);
    doc.setLineDashPattern([], 0);
  };

  const drawSolidDivider = (atY: number, width = 0.25) => {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(width);
    doc.setLineDashPattern([], 0);
    doc.line(contentX, atY, contentRight, atY);
  };

  // Track which logical copy each PDF page belongs to so we can stamp compact page numbers only when needed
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
      doc.setFont("Courier", "bold");
      doc.setFontSize(6.2);
      const contLeft = sanitizeThermalPdfText(`#${orderCode} (cont.)`);
      const contRight = copies === 2 ? `VIA ${copyIndex + 1}/2` : `PAG. ${pageInCopy}`;
      doc.text(contLeft, contentX, y + 2.2);
      doc.text(contRight, contentRight, y + 2.2, { align: "right" });
      y += 3.2;
      drawDashedDivider(y);
      y += 1.8;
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
      const size = opts.size ?? 6.4;
      const style = opts.style ?? "normal";
      const lineHeight = opts.lineHeight ?? size * 0.44;
      const indent = opts.indent ?? 0;
      const align = opts.align ?? "left";
      const text = sanitizeThermalPdfText(rawText).trim();
      if (!text) return;

      doc.setFont("Courier", style);
      doc.setFontSize(size);
      doc.setTextColor(0, 0, 0);

      const availW = Math.max(10, contentWidth - indent);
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
      opts: { size?: number; style?: "normal" | "bold"; lineHeight?: number; indent?: number } = {}
    ) => {
      const size = opts.size ?? 6.4;
      const style = opts.style ?? "normal";
      const lineHeight = opts.lineHeight ?? size * 0.44;
      const indent = opts.indent ?? 0;
      const cleanLabel = sanitizeThermalPdfText(label).trim();
      const cleanValue = sanitizeThermalPdfText(value).trim();

      doc.setFont("Courier", style);
      doc.setFontSize(size);
      doc.setTextColor(0, 0, 0);

      const valueWidth = doc.getTextWidth(cleanValue);
      const labelMaxW = Math.max(12, contentWidth - indent - valueWidth - 2);
      const labelLines = doc.splitTextToSize(cleanLabel, labelMaxW) as string[];
      const rowHeight = Math.max(1, labelLines.length) * lineHeight;

      if (labelLines.length <= 2) {
        ensureSpace(rowHeight);
      } else {
        ensureSpace(lineHeight);
      }

      labelLines.forEach((line, idx) => {
        if (idx > 0) ensureSpace(lineHeight);
        doc.text(line, contentX + indent, y + lineHeight * 0.78);
        if (idx === 0) {
          doc.text(cleanValue, contentRight, y + lineHeight * 0.78, { align: "right" });
        }
        y += lineHeight;
      });
    };

    // ------------------------------------------------------------------
    // HEADER
    // ------------------------------------------------------------------
    writeWrapped(storeName.toUpperCase(), {
      size: 7.8,
      style: "bold",
      lineHeight: 3.1,
      align: "center",
    });
    if (storePhone) {
      writeWrapped(storePhone, {
        size: 6.0,
        style: "normal",
        lineHeight: 2.5,
        align: "center",
      });
    }
    y += 0.8;
    const boxH = 4.2;
    ensureSpace(boxH + 4);
    doc.setLineWidth(0.28);
    doc.setDrawColor(0, 0, 0);
    doc.setLineDashPattern([], 0);
    doc.rect(contentX, y, contentWidth, boxH);
    doc.setFont("Courier", "bold");
    doc.setFontSize(7.4);
    doc.text("RESUMO DO PEDIDO", centerX, y + 2.95, { align: "center" });
    y += boxH + 1.0;

    writeWrapped("DOCUMENTO SEM VALOR FISCAL", {
      size: 5.5,
      style: "normal",
      lineHeight: 2.2,
      align: "center",
    });
    if (copies === 2) {
      writeWrapped(copyIndex === 0 ? "VIA 1/2 - PRODUCAO" : "VIA 2/2 - CLIENTE", {
        size: 5.9,
        style: "bold",
        lineHeight: 2.4,
        align: "center",
      });
    }
    y += 0.8;
    drawDashedDivider(y);
    y += 1.6;

    // ------------------------------------------------------------------
    // ORDER ID & DATE
    // ------------------------------------------------------------------
    writeKeyValue("PEDIDO:", `#${orderCode}`, { size: 6.6, style: "bold", lineHeight: 2.8 });
    writeKeyValue("DATA:", createdDateLabel, { size: 6.1, style: "normal", lineHeight: 2.6 });
    y += 0.8;
    drawDashedDivider(y);
    y += 1.6;

    // ------------------------------------------------------------------
    // CUSTOMER
    // ------------------------------------------------------------------
    writeWrapped("CLIENTE", { size: 6.2, style: "bold", lineHeight: 2.5 });
    writeWrapped(String(order?.customerName || "Cliente"), {
      size: 6.6,
      style: "bold",
      lineHeight: 2.75,
    });
    const customerPhone = String(order?.contact || (order as any)?.customerPhone || "").trim();
    if (customerPhone) {
      writeWrapped(`TEL: ${customerPhone}`, { size: 6.1, style: "normal", lineHeight: 2.5 });
    }
    y += 0.8;
    drawDashedDivider(y);
    y += 1.6;

    // ------------------------------------------------------------------
    // ITEMS
    // ------------------------------------------------------------------
    ensureSpace(6);
    writeWrapped(`PRODUTOS (${safeItems.length})`, {
      size: 6.3,
      style: "bold",
      lineHeight: 2.7,
      gapAfter: 0.4,
    });

    if (safeItems.length === 0) {
      writeWrapped("Nenhum item informado.", { size: 6.1, style: "italic", lineHeight: 2.6 });
    } else {
      safeItems.forEach((item: any, idx: number) => {
        const totals = computeOrderItemTotals(item);
        const details = collectItemCustomizationLines(item);
        const itemName = sanitizeThermalPdfText(item?.product_name || item?.name || "Produto").trim();

        if (idx > 0) {
          y += 0.9;
          ensureSpace(6.5);
          doc.setDrawColor(0, 0, 0);
          doc.setLineWidth(0.18);
          doc.setLineDashPattern([0.5, 0.7], 0);
          doc.line(contentX, y, contentRight, y);
          doc.setLineDashPattern([], 0);
          y += 1.4;
        } else {
          ensureSpace(5.5);
        }

        // Keep item title + unit price together when starting a page
        writeKeyValue(`${details.qty}x ${itemName}`, money(totals.totalItem), {
          size: 6.4,
          style: "bold",
          lineHeight: 2.7,
        });
        writeWrapped(`Unit.: ${money(totals.baseUnitPrice)}`, {
          size: 5.7,
          style: "normal",
          lineHeight: 2.35,
        });

        for (const vLine of details.variationLines) {
          writeWrapped(`- ${vLine}`, {
            size: 5.9,
            style: "normal",
            lineHeight: 2.45,
            indent: 1.2,
          });
        }

        if (details.addonLines.length > 0) {
          ensureSpace(4.8);
          writeWrapped("Adicionais:", {
            size: 5.8,
            style: "bold",
            lineHeight: 2.4,
            indent: 1.2,
          });
          for (const addon of details.addonLines) {
            writeKeyValue(`+ ${addon.label}`, money(addon.value), {
              size: 5.7,
              style: "normal",
              lineHeight: 2.35,
              indent: 1.6,
            });
          }
        }

        if (details.personalizationList.length > 0) {
          ensureSpace(4.8);
          writeWrapped(`Personalizacao (${details.personalizationList.length}):`, {
            size: 5.8,
            style: "bold",
            lineHeight: 2.4,
            indent: 1.2,
          });
          details.personalizationList.forEach((entry, pIdx) => {
            writeWrapped(`${pIdx + 1}. ${entry}`, {
              size: 5.7,
              style: "normal",
              lineHeight: 2.35,
              indent: 1.6,
            });
          });
        }
      });
    }

    y += 1.0;
    drawDashedDivider(y);
    y += 1.6;

    // ------------------------------------------------------------------
    // ORDER-LEVEL CUSTOMIZATIONS
    // ------------------------------------------------------------------
    if (hasOrderCustomizations) {
      ensureSpace(6);
      writeWrapped("PERSONALIZACAO GERAL", { size: 6.2, style: "bold", lineHeight: 2.6 });
      if (order?.customizationName) {
        writeWrapped(`Nome: ${order.customizationName}`, { size: 6.0, lineHeight: 2.5 });
      }
      if (customizationAge) {
        writeWrapped(`Idade: ${customizationAge}`, { size: 6.0, lineHeight: 2.5 });
      }
      if (order?.customizationTheme) {
        writeWrapped(`Tema: ${order.customizationTheme}`, { size: 6.0, lineHeight: 2.5 });
      }
      if (order?.customizationColors) {
        writeWrapped(`Cores: ${order.customizationColors}`, { size: 6.0, lineHeight: 2.5 });
      }
      if (order?.customizationArtText) {
        writeWrapped(`Texto arte: ${order.customizationArtText}`, { size: 6.0, lineHeight: 2.5 });
      }
      if (order?.customizationEventDate) {
        writeWrapped(`Evento: ${order.customizationEventDate}`, { size: 6.0, lineHeight: 2.5 });
      }
      if (order?.customizationNotes) {
        writeWrapped(`Notas: ${order.customizationNotes}`, { size: 6.0, lineHeight: 2.5 });
      }
      y += 0.8;
      drawDashedDivider(y);
      y += 1.6;
    }

    // ------------------------------------------------------------------
    // TOTALS & PAYMENT (keep compact block together when possible)
    // ------------------------------------------------------------------
    const totalsRowsCount =
      3 + (financials.discount > 0 ? 1 : 0) + (paymentInfo.tone === "partial" ? 2 : 0);
    ensureSpace(totalsRowsCount * 2.8 + 5);

    writeKeyValue("SUBTOTAL:", money(financials.subtotal), { size: 6.2, lineHeight: 2.6 });
    if (financials.discount > 0) {
      writeKeyValue("DESCONTO:", `- ${money(financials.discount)}`, { size: 6.2, lineHeight: 2.6 });
    }
    writeKeyValue(
      financials.isPickup ? "TAXA RETIRADA:" : "FRETE:",
      financials.isPickup
        ? financials.pickupFee > 0
          ? money(financials.pickupFee)
          : "GRATIS"
        : money(financials.shipping),
      { size: 6.2, lineHeight: 2.6 }
    );

    y += 0.5;
    drawSolidDivider(y, 0.25);
    y += 1.0;
    writeKeyValue("TOTAL:", money(financials.total), {
      size: 7.8,
      style: "bold",
      lineHeight: 3.3,
    });
    y += 0.4;
    writeKeyValue("PAGAMENTO:", paymentInfo.label, {
      size: 6.1,
      style: "bold",
      lineHeight: 2.6,
    });
    if (paymentInfo.tone === "partial" || financials.paidAmount > 0) {
      writeKeyValue("QUITADO:", money(financials.paidAmount), { size: 5.8, lineHeight: 2.4 });
    }
    if (financials.remainingAmount > 0.01) {
      writeKeyValue("RESTANTE:", money(financials.remainingAmount), { size: 5.8, lineHeight: 2.4 });
    }
    y += 0.8;
    drawDashedDivider(y);
    y += 1.6;

    // ------------------------------------------------------------------
    // DELIVERY / PICKUP FORECAST
    // ------------------------------------------------------------------
    ensureSpace(11);
    writeWrapped(deliveryInfo.isPickup ? "RETIRADA" : "ENTREGA / ENVIO", {
      size: 6.2,
      style: "bold",
      lineHeight: 2.6,
    });
    writeWrapped(deliveryInfo.typeLabel, { size: 6.0, lineHeight: 2.5 });
    if (deliveryInfo.productionLeadTimeLabel) {
      writeWrapped(`Producao: ${deliveryInfo.productionLeadTimeLabel}`, {
        size: 6.0,
        lineHeight: 2.5,
      });
    }
    writeWrapped(`Previsao: ${deliveryInfo.forecastLabel}`, {
      size: 6.1,
      style: "bold",
      lineHeight: 2.6,
    });
    if (deliveryInfo.addressLine) {
      writeWrapped(`End.: ${deliveryInfo.addressLine}`, { size: 5.9, lineHeight: 2.45 });
    }
    y += 0.8;
    drawDashedDivider(y);
    y += 1.6;

    // ------------------------------------------------------------------
    // OBSERVATIONS
    // ------------------------------------------------------------------
    const obsText = resolvePublicOrderObservations(order);
    if (obsText) {
      ensureSpace(6);
      writeWrapped("OBSERVACOES", { size: 6.2, style: "bold", lineHeight: 2.6 });
      const paragraphs = obsText.split(/\r?\n/);
      for (const p of paragraphs) {
        if (!p.trim()) {
          y += 1.5;
          continue;
        }
        writeWrapped(p, { size: 5.9, lineHeight: 2.45 });
      }
      y += 0.8;
      drawDashedDivider(y);
      y += 1.6;
    }

    // ------------------------------------------------------------------
    // QR CODE & FOOTER (strictly atomic — NEVER splits across pages)
    // ------------------------------------------------------------------
    const qrSize = 24;
    const footerText = sanitizeThermalPdfText(
      settings.receipt_footer || "Obrigado pela preferencia!"
    ).trim();
    doc.setFont("Courier", "normal");
    doc.setFontSize(5.5);
    const footerLines = doc.splitTextToSize(footerText, contentWidth) as string[];
    const captionText = order?.trackingToken
      ? "Escaneie para acompanhar"
      : "Identificacao do pedido";
    const qrBlockHeight = (qrDataUrl ? qrSize + 1.5 : 6.5) + 3.0 + 2.5 + footerLines.length * 2.3 + 2.0;

    ensureSpace(qrBlockHeight);
    y += 0.8;

    if (qrDataUrl) {
      const qrX = (pageWidth - qrSize) / 2;
      doc.addImage(qrDataUrl, "PNG", qrX, y, qrSize, qrSize);
      y += qrSize + 1.5;
    } else {
      const badgeW = Math.min(contentWidth, 34);
      const badgeX = (pageWidth - badgeW) / 2;
      doc.setLineWidth(0.25);
      doc.rect(badgeX, y, badgeW, 5.2);
      doc.setFont("Courier", "bold");
      doc.setFontSize(6.6);
      doc.text(`#${orderCode}`, centerX, y + 3.4, { align: "center" });
      y += 6.5;
    }

    doc.setFont("Courier", "bold");
    doc.setFontSize(6.8);
    doc.text(`#${orderCode}`, centerX, y + 2.2, { align: "center" });
    y += 3.0;

    doc.setFont("Courier", "normal");
    doc.setFontSize(5.6);
    doc.text(captionText, centerX, y + 1.8, { align: "center" });
    y += 2.8;

    doc.setFont("Courier", "normal");
    doc.setFontSize(5.5);
    for (const fLine of footerLines) {
      doc.text(fLine, centerX, y + 1.8, { align: "center" });
      y += 2.3;
    }
  }

  // Stamp total pages per copy ONLY on multi-page copies (inside printable inner area, never overlapping)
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
      doc.setFont("Courier", "normal");
      doc.setFontSize(5.0);
      doc.setTextColor(0, 0, 0);
      doc.text(
        `#${orderCode} ${meta.pageInCopy}/${copyTotal}`,
        contentRight,
        pageHeight - margin - 0.2,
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
  qrDataUrl?: string | null;
  units?: OrderLabelUnit[];
}

export const buildOrderLabelPDF = async (
  order: Partial<Order>,
  settings: Partial<SiteSettings>,
  options: OrderLabelPdfOptions = {}
): Promise<{ doc: jsPDF; filename: string; pageCount: number }> => {
  const widthMm = 58;
  const heightMm = Math.min(180, Math.max(30, Math.round(Number(options.heightMm) || 70)));
  const padX = 2.5;
  const contentW = widthMm - padX * 2;
  const centerX = widthMm / 2;

  const orientation: "portrait" | "landscape" = widthMm > heightMm ? "landscape" : "portrait";

  const doc = new jsPDF({
    orientation,
    unit: "mm",
    format: [widthMm, heightMm],
    compress: true,
  });

  const orderCode = resolveOrderCode(order);
  const customerName = String(order.customerName || "Cliente").trim();
  const dueDateLabel = formatOrderDateBR(order.deliveryDate) || "A combinar";
  const hasTrackingQr = Boolean(String(order.trackingToken || "").trim());

  const [logoAsset, qrDataUrl] = await Promise.all([
    loadImageAsDataUrl(settings.store_logo),
    options.qrDataUrl
      ? Promise.resolve(options.qrDataUrl)
      : hasTrackingQr
      ? QRCode.toDataURL(buildOrderQrPayload(order), {
          width: 180,
          margin: 1,
          errorCorrectionLevel: "M",
          color: { dark: "#000000", light: "#FFFFFF" },
        }).catch(() => null)
      : Promise.resolve(null),
  ]);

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

  // Render strictly NO financial values on labels
  labelUnits.forEach((unit, idx) => {
    if (idx > 0) doc.addPage([widthMm, heightMm], orientation);

    let y = 2.5;

    // 1. Logo (preserving aspect ratio)
    if (logoAsset) {
      try {
        const maxH = heightMm <= 45 ? 7 : 10;
        const maxW = 34;
        let lw = maxW;
        let lh = lw / (logoAsset.aspectRatio || 1);
        if (lh > maxH) {
          lh = maxH;
          lw = lh * (logoAsset.aspectRatio || 1);
        }
        doc.addImage(logoAsset.dataUrl, logoAsset.format, centerX - lw / 2, y, lw, lh);
        y += lh + 1.8;
      } catch {
        y += 1;
      }
    } else {
      doc.setFont("Helvetica", "bold");
      doc.setFontSize(7.5);
      doc.setTextColor("#000000");
      doc.text(String(settings.store_name || OFFICIAL_COMPANY_NAME), centerX, y + 3, {
        align: "center",
      });
      y += 5;
    }

    // Divider
    doc.setDrawColor("#000000");
    doc.setLineWidth(0.25);
    doc.line(padX, y, widthMm - padX, y);
    y += 3.2;

    // 2. Order Code
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor("#000000");
    doc.text(`#${orderCode}`, centerX, y + 1.2, { align: "center" });
    y += 4.6;

    // 3. Customer Name
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(7.5);
    const custLines = doc.splitTextToSize(`Cliente: ${customerName}`, contentW);
    doc.text(custLines.slice(0, 2), padX, y);
    y += Math.min(custLines.length, 2) * 3.1 + 1.2;

    // 4. Product & Quantity
    doc.setFont("Helvetica", "normal");
    doc.setFontSize(7.2);
    const prodLines = doc.splitTextToSize(`${unit.quantity}x ${unit.productName}`, contentW);
    doc.text(prodLines.slice(0, 2), padX, y);
    y += Math.min(prodLines.length, 2) * 2.9 + 0.6;

    // 5. Unit Identification (when applicable)
    if (unit.unitLabel) {
      doc.setFont("Helvetica", "bold");
      doc.setFontSize(6.6);
      const uLines = doc.splitTextToSize(unit.unitLabel, contentW);
      doc.text(uLines.slice(0, 2), padX, y);
      y += Math.min(uLines.length, 2) * 2.6 + 0.8;
    } else if (labelUnits.length > 1) {
      doc.setFont("Helvetica", "bold");
      doc.setFontSize(6.6);
      doc.text(`Unidade ${idx + 1}/${labelUnits.length}`, padX, y);
      y += 3.2;
    }

    // 6. Due Date
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(7.2);
    doc.text(`Prazo: ${dueDateLabel}`, padX, y + 0.8);
    y += 4;

    // 7. Tracking QR Code (only when available and fits)
    const remainingH = heightMm - y - 2.5;
    if (qrDataUrl && remainingH >= 15) {
      const qrSize = Math.min(20, remainingH - 3.5);
      try {
        doc.addImage(qrDataUrl, "PNG", centerX - qrSize / 2, y, qrSize, qrSize);
        doc.setFont("Helvetica", "normal");
        doc.setFontSize(5.5);
        doc.text("Acompanhe seu pedido", centerX, y + qrSize + 2.4, { align: "center" });
      } catch {
        // Skip QR if rendering fails
      }
    }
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

