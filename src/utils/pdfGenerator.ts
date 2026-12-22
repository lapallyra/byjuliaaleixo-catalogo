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
  resolveOrderProductCode,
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

