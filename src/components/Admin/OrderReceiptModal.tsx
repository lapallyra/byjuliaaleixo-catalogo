import React, { useState, useEffect, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";
import {
  X,
  Printer,
  Download,
  Eye,
  Share2,
  Loader2,
  AlertCircle,
  FileText,
  Receipt,
} from "lucide-react";
import { Order, SiteSettings } from "../../types";
import { getGlobalSettings, getSiteSettings } from "../../services/firebaseService";
import { safeFormat } from "../../lib/dateUtils";
import { formatCurrency } from "../../lib/currencyUtils";
import { ImageWithFallback } from "../ImageWithFallback";
import { appToast } from "../AppDialogProvider";
import {
  buildOrderQuotePDF,
  exportOrderReceiptPDF,
  previewOrderQuotePDF,
} from "../../utils/pdfGenerator";
import { getThermalPrintConfig } from "../../utils/thermalPrint";
import { OFFICIAL_COMPANY_ID, OFFICIAL_COMPANY_NAME } from "../../config/company";
import { computeOrderItemTotals } from "../../utils/addons";
import {
  buildOrderQrPayload,
  buildQuoteShareText,
  collectItemCustomizationLines,
  resolveOrderCode,
  resolveOrderCreatedDateLabel,
  resolveOrderDeliveryInfo,
  resolveOrderFinancials,
  resolveOrderPaymentStatusInfo,
  resolveOrderProductCode,
} from "../../utils/orderDocumentUtils";

interface OrderReceiptModalProps {
  order: Order;
  onClose: () => void;
  autoPrint?: boolean;
  initialView?: "quote" | "coupon";
}

export const OrderReceiptModal: React.FC<OrderReceiptModalProps> = ({
  order,
  onClose,
  autoPrint = false,
  initialView,
}) => {
  const [settings, setSettings] = useState<Partial<SiteSettings>>({});
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [viewMode, setViewMode] = useState<"quote" | "coupon">(
    initialView ?? (autoPrint ? "coupon" : "quote")
  );
  const [copies, setCopies] = useState<1 | 2>(() => getThermalPrintConfig().copies);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrReady, setQrReady] = useState(false);
  const [pdfAction, setPdfAction] = useState<"idle" | "preview" | "download" | "share">("idle");
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [hasPrintedOnce, setHasPrintedOnce] = useState(false);

  const hasAutoPrintedRef = useRef(false);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Derived canonical order info shared between A4 Quote and 58mm Thermal Receipt
  const orderCode = useMemo(() => resolveOrderCode(order), [order]);
  const createdDateLabel = useMemo(() => resolveOrderCreatedDateLabel(order, true), [order]);
  const emittedAtLabel = useMemo(() => safeFormat(new Date(), "dd/MM/yyyy HH:mm"), []);
  const paymentInfo = useMemo(() => resolveOrderPaymentStatusInfo(order), [order]);
  const deliveryInfo = useMemo(() => resolveOrderDeliveryInfo(order), [order]);
  const financials = useMemo(() => resolveOrderFinancials(order), [order]);
  const safeItems = useMemo(() => (Array.isArray(order?.items) ? order.items : []), [order]);
  const storeName = settings.store_name || OFFICIAL_COMPANY_NAME;
  const storeCnpj = String(settings.store_cnpj || "").trim();
  const storePhone = String(
    (settings as any)?.whatsapp_number ||
      (settings as any)?.store_phone ||
      (settings as any)?.store_whatsapp ||
      ""
  ).trim();
  const storeAddress = String(settings.store_address || "").trim();
  const storeEmail = String((settings as any)?.store_email || "").trim();
  const storeLogo = String(settings.store_logo || "").trim();
  const customizationAge = String((order as any)?.customizationAge || "").trim();
  const qrPayload = useMemo(() => buildOrderQrPayload(order), [order]);

  // Load company settings with timeout fallback so documents always open quickly
  useEffect(() => {
    let active = true;
    setSettingsLoaded(false);

    const fallbackTimer = setTimeout(() => {
      if (active) setSettingsLoaded(true);
    }, 1200);

    const load = async () => {
      try {
        const [data, globalData] = await Promise.all([
          getSiteSettings(OFFICIAL_COMPANY_ID).catch(() => null),
          getGlobalSettings().catch(() => null),
        ]);
        if (!active) return;
        if (data && globalData) {
          setSettings({ ...globalData, ...data });
        } else if (data) {
          setSettings(data);
        } else if (globalData) {
          setSettings(globalData);
        }
      } catch {
        // Ignore network errors; fallback defaults keep document usable
      } finally {
        clearTimeout(fallbackTimer);
        if (active) setSettingsLoaded(true);
      }
    };

    load();
    return () => {
      active = false;
      clearTimeout(fallbackTimer);
    };
  }, [order?.companyId, order?.id, order?.code]);

  // Generate real monochrome QR Code for 58mm thermal receipt (never blocks printing)
  useEffect(() => {
    let active = true;
    setQrReady(false);

    const fallbackTimer = setTimeout(() => {
      if (active) setQrReady(true);
    }, 800);

    const generateQr = async () => {
      try {
        const url = await QRCode.toDataURL(qrPayload || orderCode, {
          width: 180,
          margin: 1,
          errorCorrectionLevel: "M",
          color: { dark: "#000000", light: "#FFFFFF" },
        });
        if (active) setQrDataUrl(url);
      } catch {
        if (active) setQrDataUrl(null);
      } finally {
        clearTimeout(fallbackTimer);
        if (active) setQrReady(true);
      }
    };

    generateQr();
    return () => {
      active = false;
      clearTimeout(fallbackTimer);
    };
  }, [qrPayload, orderCode]);

  const triggerBrowserPrint = (isAuto = false) => {
    try {
      setHasPrintedOnce(true);
      if (isAuto) {
        appToast(
          `Diálogo de impressão aberto para o resumo 58mm (#${orderCode}). Confirme ou ative --kiosk-printing para saída silenciosa.`,
          "info"
        );
      }
      window.print();
    } catch (err) {
      console.error("[OrderReceiptModal] Erro ao acionar impressão:", err);
      appToast(
        "Não foi possível abrir o diálogo de impressão. Use Baixar PDF ou verifique a impressora.",
        "error"
      );
    }
  };

  // Auto-print 58mm thermal summary once per modal mount when explicitly requested
  useEffect(() => {
    if (
      !autoPrint ||
      viewMode !== "coupon" ||
      !settingsLoaded ||
      !qrReady ||
      hasAutoPrintedRef.current
    ) {
      return;
    }

    hasAutoPrintedRef.current = true;
    const { autoCloseAfterPrint } = getThermalPrintConfig();

    const handleAfterPrint = () => {
      window.removeEventListener("afterprint", handleAfterPrint);
      if (autoCloseAfterPrint) {
        onCloseRef.current();
      }
    };

    if (autoCloseAfterPrint) {
      window.addEventListener("afterprint", handleAfterPrint);
    }

    const timer = setTimeout(() => {
      triggerBrowserPrint(true);
    }, 220);

    return () => {
      clearTimeout(timer);
      window.removeEventListener("afterprint", handleAfterPrint);
    };
  }, [autoPrint, viewMode, settingsLoaded, qrReady]);

  const handlePreviewPdf = async () => {
    setPdfError(null);
    setPdfAction("preview");
    try {
      await previewOrderQuotePDF(order, settings);
    } catch (err: any) {
      console.error("[OrderReceiptModal] Erro ao visualizar PDF:", err);
      const message = err?.message || "Erro ao gerar visualização do orçamento em PDF.";
      setPdfError(message);
      appToast(message, "error");
    } finally {
      setPdfAction("idle");
    }
  };

  const handleDownloadPdf = async () => {
    setPdfError(null);
    setPdfAction("download");
    try {
      await exportOrderReceiptPDF(order, settings);
      appToast(`PDF do orçamento #${orderCode} gerado para download.`, "success");
    } catch (err: any) {
      console.error("[OrderReceiptModal] Erro ao baixar PDF:", err);
      const message = err?.message || "Erro ao gerar PDF do orçamento.";
      setPdfError(message);
      appToast(message, "error");
    } finally {
      setPdfAction("idle");
    }
  };

  const handleSharePdf = async () => {
    setPdfError(null);
    setPdfAction("share");
    try {
      const { blob, filename } = await buildOrderQuotePDF(order, settings);
      const shareText = buildQuoteShareText(order, settings);
      const file =
        typeof File !== "undefined"
          ? new File([blob], filename, { type: "application/pdf" })
          : null;

      if (
        typeof navigator !== "undefined" &&
        typeof navigator.share === "function" &&
        file &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [file] })
      ) {
        await navigator.share({
          title: `Orçamento Pedido #${orderCode}`,
          text: shareText,
          files: [file],
        });
        return;
      }

      // Fallback: download PDF and copy formatted quote summary
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);

      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareText).catch(() => {});
        appToast(
          "PDF baixado e resumo copiado para a área de transferência.",
          "success"
        );
      } else {
        appToast("PDF do orçamento baixado para compartilhamento manual.", "info");
      }
    } catch (err: any) {
      if (err?.name === "AbortError") {
        // User canceled native share sheet
        return;
      }
      console.error("[OrderReceiptModal] Erro ao compartilhar PDF:", err);
      const message = err?.message || "Não foi possível compartilhar o orçamento.";
      setPdfError(message);
      appToast(message, "error");
    } finally {
      setPdfAction("idle");
    }
  };

  const hasOrderCustomizations = Boolean(
    order?.customizationName ||
      customizationAge ||
      order?.customizationTheme ||
      order?.customizationColors ||
      order?.customizationArtText ||
      order?.customizationEventDate ||
      order?.customizationNotes
  );

  const renderThermalCopy = (copyIndex: number) => (
    <div
      key={`copy-${copyIndex}`}
      className={`thermal-58-sheet bg-white text-black font-mono text-[10px] leading-[1.35] w-full max-w-[58mm] mx-auto px-[2mm] py-[3mm] box-border ${
        copyIndex > 0 ? "thermal-copy-break mt-6 pt-4 border-t-2 border-dashed border-black" : ""
      }`}
    >
      {/* Header */}
      <div className="text-center border-b border-dashed border-black pb-2 mb-2">
        <p className="font-bold text-[11px] uppercase tracking-tight leading-tight">
          {storeName}
        </p>
        {storePhone && <p className="text-[9px] mt-0.5">{storePhone}</p>}
        <p className="font-bold text-[11px] uppercase tracking-wide mt-1.5 border border-black py-0.5 px-1">
          RESUMO DO PEDIDO
        </p>
        <p className="text-[8.5px] uppercase mt-0.5">Documento sem valor fiscal</p>
        {copies === 2 && (
          <p className="text-[8.5px] font-bold mt-0.5">
            {copyIndex === 0 ? "VIA 1/2 — PRODUÇÃO" : "VIA 2/2 — CLIENTE"}
          </p>
        )}
      </div>

      {/* Order ID & Date */}
      <div className="border-b border-dashed border-black pb-1.5 mb-2 space-y-0.5">
        <div className="flex justify-between gap-1">
          <span className="font-bold">PEDIDO:</span>
          <span className="font-bold">#{orderCode}</span>
        </div>
        <div className="flex justify-between gap-1">
          <span>DATA:</span>
          <span>{createdDateLabel}</span>
        </div>
      </div>

      {/* Customer */}
      <div className="border-b border-dashed border-black pb-1.5 mb-2 space-y-0.5 break-words">
        <p className="font-bold uppercase text-[9.5px]">CLIENTE</p>
        <p className="font-bold">{order?.customerName || "Cliente"}</p>
        {(order?.contact || (order as any)?.customerPhone) && (
          <p>TEL: {order?.contact || (order as any)?.customerPhone}</p>
        )}
      </div>

      {/* Items */}
      <div className="border-b border-dashed border-black pb-1.5 mb-2">
        <p className="font-bold uppercase text-[9.5px] mb-1">PRODUTOS ({safeItems.length})</p>
        {safeItems.length === 0 ? (
          <p className="italic">Nenhum item informado.</p>
        ) : (
          <div className="space-y-2">
            {safeItems.map((item: any, idx: number) => {
              const totals = computeOrderItemTotals(item);
              const details = collectItemCustomizationLines(item);
              const name = String(item?.product_name || item?.name || "Produto").trim();
              return (
                <div
                  key={`t-item-${idx}`}
                  className={idx > 0 ? "border-t border-dotted border-black pt-1.5" : ""}
                >
                  <div className="flex justify-between items-start gap-1 font-bold">
                    <span className="break-words flex-1">
                      {details.qty}x {name}
                    </span>
                    <span className="whitespace-nowrap shrink-0">
                      {formatCurrency(totals.totalItem)}
                    </span>
                  </div>
                  <p className="text-[8.5px]">
                    Unit.: {formatCurrency(totals.baseUnitPrice)}
                  </p>
                  {details.variationLines.map((line, vIdx) => (
                    <p key={`v-${vIdx}`} className="text-[9px] break-words pl-1">
                      - {line}
                    </p>
                  ))}
                  {details.addonLines.length > 0 && (
                    <div className="pl-1 mt-0.5">
                      <p className="text-[8.5px] font-bold">Adicionais:</p>
                      {details.addonLines.map((addon, aIdx) => (
                        <div
                          key={`a-${aIdx}`}
                          className="flex justify-between gap-1 text-[8.5px]"
                        >
                          <span className="break-words">+ {addon.label}</span>
                          <span className="whitespace-nowrap shrink-0">
                            {formatCurrency(addon.value)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {details.personalizationList.length > 0 && (
                    <div className="pl-1 mt-0.5">
                      <p className="text-[8.5px] font-bold">
                        Personalização ({details.personalizationList.length}):
                      </p>
                      {details.personalizationList.map((entry, pIdx) => (
                        <p key={`p-${pIdx}`} className="text-[8.5px] break-words">
                          {pIdx + 1}. {entry}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Order-level Customizations */}
      {hasOrderCustomizations && (
        <div className="border-b border-dashed border-black pb-1.5 mb-2 break-words space-y-0.5">
          <p className="font-bold uppercase text-[9.5px]">PERSONALIZAÇÃO GERAL</p>
          {order?.customizationName && <p>Nome: {order.customizationName}</p>}
          {customizationAge && <p>Idade: {customizationAge}</p>}
          {order?.customizationTheme && <p>Tema: {order.customizationTheme}</p>}
          {order?.customizationColors && <p>Cores: {order.customizationColors}</p>}
          {order?.customizationArtText && <p>Texto arte: {order.customizationArtText}</p>}
          {order?.customizationEventDate && <p>Evento: {order.customizationEventDate}</p>}
          {order?.customizationNotes && <p>Notas: {order.customizationNotes}</p>}
        </div>
      )}

      {/* Totals & Payment Status */}
      <div className="border-b border-dashed border-black pb-1.5 mb-2 space-y-0.5">
        <div className="flex justify-between gap-1">
          <span>SUBTOTAL:</span>
          <span>{formatCurrency(financials.subtotal)}</span>
        </div>
        {financials.discount > 0 && (
          <div className="flex justify-between gap-1">
            <span>DESCONTO:</span>
            <span>- {formatCurrency(financials.discount)}</span>
          </div>
        )}
        <div className="flex justify-between gap-1">
          <span>{financials.isPickup ? "TAXA RETIRADA:" : "FRETE:"}</span>
          <span>
            {financials.isPickup
              ? financials.pickupFee > 0
                ? formatCurrency(financials.pickupFee)
                : "GRÁTIS"
              : formatCurrency(financials.shipping)}
          </span>
        </div>
        <div className="flex justify-between gap-1 font-bold text-[12px] border-t border-black pt-1 mt-1">
          <span>TOTAL:</span>
          <span>{formatCurrency(financials.total)}</span>
        </div>
        <div className="flex justify-between gap-1 pt-0.5">
          <span className="font-bold">PAGAMENTO:</span>
          <span className="font-bold text-right">{paymentInfo.label}</span>
        </div>
        {paymentInfo.tone === "partial" && (
          <>
            <div className="flex justify-between gap-1 text-[9px]">
              <span>PAGO (LEGADO):</span>
              <span>{formatCurrency(financials.paidAmount)}</span>
            </div>
            <div className="flex justify-between gap-1 text-[9px]">
              <span>SALDO:</span>
              <span>{formatCurrency(financials.remainingAmount)}</span>
            </div>
          </>
        )}
      </div>

      {/* Delivery / Pickup Forecast */}
      <div className="border-b border-dashed border-black pb-1.5 mb-2 break-words space-y-0.5">
        <p className="font-bold uppercase text-[9.5px]">
          {deliveryInfo.isPickup ? "RETIRADA" : "ENTREGA / ENVIO"}
        </p>
        <p>{deliveryInfo.typeLabel}</p>
        {deliveryInfo.productionLeadTimeLabel && (
          <p>Produção: {deliveryInfo.productionLeadTimeLabel}</p>
        )}
        <p className="font-bold">Previsão: {deliveryInfo.forecastLabel}</p>
        {deliveryInfo.addressLine && <p>End.: {deliveryInfo.addressLine}</p>}
      </div>

      {/* Observations */}
      {order?.observations && String(order.observations).trim() && (
        <div className="border-b border-dashed border-black pb-1.5 mb-2 break-words">
          <p className="font-bold uppercase text-[9.5px]">OBSERVAÇÕES</p>
          <p className="whitespace-pre-wrap">{String(order.observations).trim()}</p>
        </div>
      )}

      {/* QR Code Identification */}
      <div className="text-center pt-1.5 flex flex-col items-center">
        {qrDataUrl ? (
          <img
            src={qrDataUrl}
            alt={`QR Code do pedido ${orderCode}`}
            className="w-[26mm] h-[26mm] block bg-white"
          />
        ) : (
          <div className="border border-black px-2 py-1 text-[9px] font-bold">
            #{orderCode}
          </div>
        )}
        <p className="font-bold text-[10px] tracking-wider mt-1">#{orderCode}</p>
        <p className="text-[8.5px] mt-0.5">
          {order?.trackingToken ? "Escaneie para acompanhar" : "Identificação do pedido"}
        </p>
        <p className="text-[8px] mt-2 leading-tight">
          {settings.receipt_footer || "Obrigado pela preferência!"}
        </p>
      </div>
    </div>
  );

  const modalContent = (
    <div className="thermal-print-portal-root fixed inset-0 z-[200] flex items-center justify-center p-2 sm:p-4 bg-black/55 backdrop-blur-sm overflow-y-auto print:p-0 print:bg-white print:block">
      <div className="bg-[#FAF8F5] w-full max-w-4xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh] print:max-h-none print:shadow-none print:w-full print:max-w-none print:rounded-none print:bg-white">
        {/* Toolbar (Never Printed) */}
        <div className="px-3 py-3 border-b border-[#E8DFCE] flex flex-wrap justify-between items-center gap-2 bg-white print:hidden sticky top-0 z-10">
          {/* Document Switcher */}
          <div className="flex items-center gap-1 p-1 bg-[#F3ECDF] rounded-xl">
            <button
              type="button"
              onClick={() => {
                setViewMode("quote");
                setPdfError(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all ${
                viewMode === "quote"
                  ? "bg-[#0F2C59] text-white shadow-sm"
                  : "text-[#1B2537]/75 hover:text-[#0F2C59]"
              }`}
            >
              <FileText size={14} />
              <span>Orçamento (A4)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode("coupon");
                setPdfError(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all ${
                viewMode === "coupon"
                  ? "bg-[#0F2C59] text-white shadow-sm"
                  : "text-[#1B2537]/75 hover:text-[#0F2C59]"
              }`}
            >
              <Receipt size={14} />
              <span>Cupom 58mm</span>
            </button>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            {viewMode === "coupon" ? (
              <>
                <select
                  aria-label="Quantidade de vias"
                  value={copies}
                  onChange={(e) => setCopies(Number(e.target.value) === 2 ? 2 : 1)}
                  className="h-9 px-2.5 bg-[#FAF8F5] border border-[#E2D6C0] rounded-xl text-xs font-bold text-[#1B2537] outline-none"
                >
                  <option value={1}>1 via</option>
                  <option value={2}>2 vias</option>
                </select>
                <button
                  type="button"
                  onClick={() => triggerBrowserPrint(false)}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 bg-[#0F2C59] hover:bg-[#163B74] text-white rounded-xl text-xs font-bold whitespace-nowrap transition-colors"
                >
                  <Printer size={14} />
                  <span>{hasPrintedOnce ? "Reimprimir 58mm" : "Imprimir 58mm"}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handlePreviewPdf}
                  disabled={pdfAction !== "idle"}
                  className="inline-flex items-center gap-1.5 h-9 px-3 bg-white hover:bg-[#F3ECDF] border border-[#DFD2BA] text-[#0F2C59] rounded-xl text-xs font-bold whitespace-nowrap disabled:opacity-60 transition-colors"
                >
                  {pdfAction === "preview" ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Eye size={14} />
                  )}
                  <span>Visualizar PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => triggerBrowserPrint(false)}
                  disabled={pdfAction !== "idle"}
                  className="inline-flex items-center gap-1.5 h-9 px-3 bg-white hover:bg-[#F3ECDF] border border-[#DFD2BA] text-[#0F2C59] rounded-xl text-xs font-bold whitespace-nowrap disabled:opacity-60 transition-colors"
                >
                  <Printer size={14} />
                  <span>Imprimir</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  disabled={pdfAction !== "idle"}
                  className="inline-flex items-center gap-1.5 h-9 px-3 bg-[#0F2C59] hover:bg-[#163B74] text-white rounded-xl text-xs font-bold whitespace-nowrap disabled:opacity-60 transition-colors"
                >
                  {pdfAction === "download" ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Download size={14} />
                  )}
                  <span>Baixar PDF</span>
                </button>
                <button
                  type="button"
                  onClick={handleSharePdf}
                  disabled={pdfAction !== "idle"}
                  className="inline-flex items-center gap-1.5 h-9 px-3 bg-[#D4AF37] hover:bg-[#C29E2D] text-[#0F2C59] rounded-xl text-xs font-bold whitespace-nowrap disabled:opacity-60 transition-colors"
                >
                  {pdfAction === "share" ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Share2 size={14} />
                  )}
                  <span>Compartilhar</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="h-9 w-9 inline-flex items-center justify-center rounded-xl border border-transparent hover:bg-slate-100 text-[#1B2537] transition-colors"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Inline error feedback (never fails silently) */}
        {pdfError && (
          <div className="mx-3 mt-3 px-3 py-2.5 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2 text-xs text-red-700 print:hidden">
            <AlertCircle size={15} className="shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-bold">Não foi possível concluir a operação do PDF</p>
              <p className="mt-0.5">{pdfError}</p>
            </div>
          </div>
        )}

        {/* Document Body */}
        <div
          id="printable-receipt"
          className={`flex-1 overflow-y-auto print:overflow-visible print:p-0 ${
            viewMode === "coupon"
              ? "p-4 bg-[#F3ECDF]/60 print:bg-white"
              : "p-3 sm:p-5 bg-[#FAF8F5] print:bg-white"
          }`}
        >
          {viewMode === "coupon" ? (
            <div className="flex flex-col items-center">
              <div className="bg-white shadow-md border border-[#E5DAC5] print:border-none print:shadow-none w-[58mm] max-w-full">
                {Array.from({ length: copies }).map((_, idx) => renderThermalCopy(idx))}
              </div>
              <p className="print:hidden text-[11px] text-[#1B2537]/65 text-center mt-3 max-w-md leading-relaxed">
                Impressão automática usa o diálogo do navegador, exceto se a estação do ateliê
                for iniciada com <span className="font-mono font-bold">--kiosk-printing</span> e
                a impressora térmica 58mm definida como padrão (margens 0mm).
              </p>
            </div>
          ) : (
            /* A4 COMMERCIAL QUOTE SHEET */
            <div className="a4-quote-sheet bg-white text-[#1B2537] border border-[#D8CEBC] shadow-sm print:border-none print:shadow-none mx-auto w-full p-4 sm:p-7 box-border">
              {/* Top Brand Accent Bar */}
              <div className="h-[3px] w-full bg-[#0F2C59] mb-4" />

              {/* Header */}
              <div className="flex flex-col sm:flex-row justify-between items-start gap-4 pb-4 border-b border-[#D4AF37]">
                <div className="flex items-start gap-3 min-w-0">
                  {storeLogo ? (
                    <div className="w-14 h-14 border border-[#E5DAC5] bg-white flex items-center justify-center shrink-0 overflow-hidden">
                      <ImageWithFallback
                        src={storeLogo}
                        alt={storeName}
                        className="w-full h-full object-contain"
                      />
                    </div>
                  ) : (
                    <div className="w-14 h-14 bg-[#0F2C59] text-[#D4AF37] border border-[#D4AF37] flex items-center justify-center shrink-0 font-serif text-lg font-bold tracking-wider">
                      MP
                    </div>
                  )}
                  <div className="min-w-0">
                    <h1 className="text-[clamp(16px,2.2vw,22px)] font-bold text-[#0F2C59] whitespace-nowrap leading-tight">
                      {storeName}
                    </h1>
                    <div className="text-[11px] text-[#475569] mt-1 space-y-0.5 leading-snug">
                      {storeCnpj && <p>CNPJ: {storeCnpj}</p>}
                      {storePhone && <p>Contato: {storePhone}</p>}
                      {storeEmail && <p>E-mail: {storeEmail}</p>}
                      {storeAddress && <p>{storeAddress}</p>}
                    </div>
                  </div>
                </div>

                {/* Order Meta Box */}
                <div className="w-full sm:w-auto sm:min-w-[210px] border border-[#0F2C59]/25 bg-[#FCF9F3] px-3.5 py-2.5 text-left sm:text-right shrink-0">
                  <p className="text-[9.5px] font-bold uppercase tracking-widest text-[#A88334]">
                    Identificação do Documento
                  </p>
                  <p className="text-lg font-bold text-[#0F2C59] leading-tight mt-0.5">
                    #{orderCode}
                  </p>
                  <p className="text-[10.5px] text-[#475569] mt-1">
                    Data do pedido: <strong className="text-[#1B2537]">{createdDateLabel}</strong>
                  </p>
                  <p className="text-[10px] text-[#64748B]">
                    Emitido em: {emittedAtLabel}
                  </p>
                </div>
              </div>

              {/* Mandatory Non-Fiscal Commercial Banner */}
              <div className="my-3.5 py-2 px-3 bg-[#F3ECDF] border-y border-[#D4AF37]/70 text-center">
                <h2 className="text-[clamp(11px,1.5vw,13px)] font-bold uppercase tracking-widest text-[#0F2C59] whitespace-nowrap">
                  ORÇAMENTO — DOCUMENTO SEM VALOR FISCAL
                </h2>
              </div>

              {/* Customer, Delivery & Payment Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mb-4">
                <div className="border border-[#E2D9C8] p-2.5 bg-white">
                  <p className="text-[9.5px] font-bold uppercase tracking-wider text-[#A88334] border-b border-[#EFE8DA] pb-1 mb-1.5">
                    Dados do Cliente
                  </p>
                  <p className="text-xs font-bold text-[#0F2C59] break-words">
                    {order?.customerName || "Cliente não informado"}
                  </p>
                  {(order?.contact || (order as any)?.customerPhone) && (
                    <p className="text-[11px] text-[#334155] mt-0.5">
                      Tel.: {order?.contact || (order as any)?.customerPhone}
                    </p>
                  )}
                  {order?.customerCpfCnpj && (
                    <p className="text-[11px] text-[#334155] mt-0.5">
                      Doc.: {order.customerCpfCnpj}
                    </p>
                  )}
                </div>

                <div className="border border-[#E2D9C8] p-2.5 bg-white">
                  <p className="text-[9.5px] font-bold uppercase tracking-wider text-[#A88334] border-b border-[#EFE8DA] pb-1 mb-1.5">
                    Prazo & Entrega
                  </p>
                  <p className="text-xs font-bold text-[#0F2C59]">{deliveryInfo.typeLabel}</p>
                  {deliveryInfo.productionLeadTimeLabel && (
                    <p className="text-[11px] text-[#334155] mt-0.5">
                      Produção: <strong>{deliveryInfo.productionLeadTimeLabel}</strong>
                    </p>
                  )}
                  <p className="text-[11px] text-[#334155] mt-0.5">
                    Previsão: <strong>{deliveryInfo.forecastLabel}</strong>
                  </p>
                  {deliveryInfo.addressLine && (
                    <p className="text-[10.5px] text-[#475569] mt-0.5 break-words">
                      {deliveryInfo.addressLine}
                    </p>
                  )}
                </div>

                <div className="border border-[#E2D9C8] p-2.5 bg-white">
                  <p className="text-[9.5px] font-bold uppercase tracking-wider text-[#A88334] border-b border-[#EFE8DA] pb-1 mb-1.5">
                    Situação do Pagamento
                  </p>
                  <p className="text-xs font-bold text-[#0F2C59]">{paymentInfo.label}</p>
                  {order?.paymentMethod && (
                    <p className="text-[11px] text-[#334155] mt-0.5 uppercase">
                      Meio: {String(order.paymentMethod).replace(/_/g, " ")}
                    </p>
                  )}
                  {order?.isWholesale && (
                    <p className="text-[10.5px] font-semibold text-[#A88334] mt-0.5">
                      Modalidade: Atacado
                    </p>
                  )}
                </div>
              </div>

              {/* Items Table */}
              <div className="overflow-x-auto mb-4">
                <table className="w-full border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-[#0F2C59] text-white">
                      <th className="py-2 px-2 text-left font-bold uppercase text-[9.5px] tracking-wider border border-[#0F2C59] w-[72px]">
                        Código
                      </th>
                      <th className="py-2 px-2 text-left font-bold uppercase text-[9.5px] tracking-wider border border-[#0F2C59]">
                        Descrição / Personalizações / Adicionais
                      </th>
                      <th className="py-2 px-2 text-center font-bold uppercase text-[9.5px] tracking-wider border border-[#0F2C59] w-[48px]">
                        Qtd
                      </th>
                      <th className="py-2 px-2 text-right font-bold uppercase text-[9.5px] tracking-wider border border-[#0F2C59] w-[86px]">
                        Vlr. Unit.
                      </th>
                      <th className="py-2 px-2 text-right font-bold uppercase text-[9.5px] tracking-wider border border-[#0F2C59] w-[92px]">
                        Subtotal
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {safeItems.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="py-5 px-3 text-center text-[#64748B] border border-[#E2D9C8]"
                        >
                          Nenhum item cadastrado neste pedido.
                        </td>
                      </tr>
                    ) : (
                      safeItems.map((item: any, idx: number) => {
                        const totals = computeOrderItemTotals(item);
                        const details = collectItemCustomizationLines(item);
                        const code = resolveOrderProductCode(item, idx);
                        const title = String(item?.product_name || item?.name || "Produto").trim();
                        return (
                          <tr
                            key={`q-item-${idx}`}
                            className={idx % 2 === 1 ? "bg-[#FCF9F3]/70" : "bg-white"}
                          >
                            <td className="py-2 px-2 align-top border border-[#E2D9C8] font-mono text-[10px] text-[#475569] break-all">
                              {code}
                            </td>
                            <td className="py-2 px-2 align-top border border-[#E2D9C8] break-words">
                              <p className="font-bold text-[#0F2C59] leading-snug">{title}</p>
                              {details.variationLines.length > 0 && (
                                <ul className="mt-1 space-y-0.5 text-[10px] text-[#334155]">
                                  {details.variationLines.map((line, vIdx) => (
                                    <li key={`qv-${vIdx}`}>• {line}</li>
                                  ))}
                                </ul>
                              )}
                              {details.addonLines.length > 0 && (
                                <div className="mt-1 text-[10px] text-[#334155]">
                                  <span className="font-semibold text-[#A88334]">Adicionais: </span>
                                  {details.addonLines
                                    .map((a) => `${a.label} (${formatCurrency(a.value)})`)
                                    .join(" • ")}
                                </div>
                              )}
                              {details.personalizationList.length > 0 && (
                                <div className="mt-1 pt-1 border-t border-dotted border-[#DED3BF]">
                                  <p className="text-[9.5px] font-bold uppercase text-[#0F2C59]">
                                    Lista de personalização ({details.personalizationList.length}):
                                  </p>
                                  <p className="text-[9.5px] text-[#334155] leading-relaxed mt-0.5 break-words">
                                    {details.personalizationList
                                      .map((entry, pIdx) => `${pIdx + 1}. ${entry}`)
                                      .join("  |  ")}
                                  </p>
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-2 align-top text-center border border-[#E2D9C8] font-semibold">
                              {details.qty}
                            </td>
                            <td className="py-2 px-2 align-top text-right border border-[#E2D9C8] font-mono whitespace-nowrap">
                              {formatCurrency(totals.baseUnitPrice)}
                            </td>
                            <td className="py-2 px-2 align-top text-right border border-[#E2D9C8] font-mono font-bold text-[#0F2C59] whitespace-nowrap">
                              {formatCurrency(totals.totalItem)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Order-level Personalizations Box */}
              {hasOrderCustomizations && (
                <div className="border border-[#D4AF37]/70 bg-[#FCF9F3] p-2.5 mb-4 text-[11px]">
                  <p className="text-[9.5px] font-bold uppercase tracking-wider text-[#A88334] mb-1">
                    Personalizações Gerais do Pedido
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5 text-[#1B2537]">
                    {order?.customizationName && (
                      <p>
                        <strong>Nome:</strong> {order.customizationName}
                      </p>
                    )}
                    {customizationAge && (
                      <p>
                        <strong>Idade:</strong> {customizationAge}
                      </p>
                    )}
                    {order?.customizationTheme && (
                      <p>
                        <strong>Tema:</strong> {order.customizationTheme}
                      </p>
                    )}
                    {order?.customizationColors && (
                      <p>
                        <strong>Cores:</strong> {order.customizationColors}
                      </p>
                    )}
                    {order?.customizationArtText && (
                      <p>
                        <strong>Texto da arte:</strong> {order.customizationArtText}
                      </p>
                    )}
                    {order?.customizationEventDate && (
                      <p>
                        <strong>Data do evento:</strong> {order.customizationEventDate}
                      </p>
                    )}
                    {order?.customizationNotes && (
                      <p className="sm:col-span-2 whitespace-pre-wrap">
                        <strong>Detalhes:</strong> {order.customizationNotes}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* Bottom Grid: Observations + Financial Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-start">
                <div className="sm:col-span-3 border border-[#E2D9C8] p-3 text-[10.5px] leading-relaxed">
                  <p className="text-[9.5px] font-bold uppercase tracking-wider text-[#A88334] border-b border-[#EFE8DA] pb-1 mb-1.5">
                    Observações Comerciais
                  </p>
                  <p className="whitespace-pre-wrap text-[#334155]">
                    {order?.observations && String(order.observations).trim()
                      ? String(order.observations).trim()
                      : "Nenhuma observação adicional registrada."}
                  </p>
                  <p className="text-[9.5px] text-[#64748B] mt-2 pt-2 border-t border-dotted border-[#E2D9C8]">
                    {settings.receipt_footer ||
                      "Documento comercial sem validade fiscal. Os prazos de produção iniciam após confirmação do pagamento integral e aprovação da arte quando aplicável."}
                  </p>
                </div>

                <div className="sm:col-span-2 border border-[#0F2C59]/30 bg-[#FCF9F3] p-3 text-[11px] space-y-1.5">
                  <div className="flex justify-between gap-2 text-[#475569]">
                    <span>Subtotal (produtos e adicionais)</span>
                    <span className="font-mono font-semibold whitespace-nowrap">
                      {formatCurrency(financials.subtotal)}
                    </span>
                  </div>
                  {financials.discount > 0 && (
                    <div className="flex justify-between gap-2 text-[#9F1239]">
                      <span>Desconto</span>
                      <span className="font-mono font-semibold whitespace-nowrap">
                        - {formatCurrency(financials.discount)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2 text-[#475569]">
                    <span>{financials.isPickup ? "Taxa de retirada" : "Frete / Entrega"}</span>
                    <span className="font-mono font-semibold whitespace-nowrap">
                      {financials.isPickup
                        ? financials.pickupFee > 0
                          ? formatCurrency(financials.pickupFee)
                          : "Grátis"
                        : formatCurrency(financials.shipping)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 pt-2 mt-1 border-t border-[#0F2C59] text-[#0F2C59]">
                    <span className="font-bold uppercase tracking-wide text-xs">Valor Total</span>
                    <span className="font-mono font-bold text-base whitespace-nowrap">
                      {formatCurrency(financials.total)}
                    </span>
                  </div>
                  {paymentInfo.tone === "partial" && (
                    <div className="pt-1.5 border-t border-dotted border-[#D4AF37] text-[10px] space-y-0.5 text-[#475569]">
                      <div className="flex justify-between">
                        <span>Pago anteriormente (legado)</span>
                        <span className="font-mono">{formatCurrency(financials.paidAmount)}</span>
                      </div>
                      <div className="flex justify-between font-bold text-[#0F2C59]">
                        <span>Saldo restante</span>
                        <span className="font-mono">
                          {formatCurrency(financials.remainingAmount)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Quiet Footer */}
              <div className="mt-5 pt-2.5 border-t border-[#E8DFCE] flex justify-between items-center text-[9.5px] text-[#64748B]">
                <span>{storeName} — Pedido #{orderCode}</span>
                <span>Documento comercial sem valor fiscal</span>
              </div>
            </div>
          )}
        </div>
      </div>

      <style
        dangerouslySetInnerHTML={{
          __html: `
        @media print {
          html, body {
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
          }
          body > *:not(.thermal-print-portal-root) {
            display: none !important;
          }
          .thermal-print-portal-root {
            position: static !important;
            inset: auto !important;
            display: block !important;
            width: ${viewMode === "coupon" ? "58mm" : "100%"} !important;
            padding: 0 !important;
            margin: 0 !important;
            background: #ffffff !important;
            overflow: visible !important;
          }
          .thermal-print-portal-root > div {
            position: static !important;
            width: 100% !important;
            max-width: none !important;
            height: auto !important;
            max-height: none !important;
            margin: 0 !important;
            padding: 0 !important;
            box-shadow: none !important;
            border: none !important;
            border-radius: 0 !important;
            overflow: visible !important;
            background: #ffffff !important;
          }
          .print\\:hidden {
            display: none !important;
          }
          #printable-receipt {
            visibility: visible !important;
            display: block !important;
            padding: 0 !important;
            margin: 0 !important;
            background: #ffffff !important;
            width: ${viewMode === "coupon" ? "58mm" : "100%"} !important;
            max-width: ${viewMode === "coupon" ? "58mm" : "none"} !important;
          }
          .thermal-58-sheet {
            width: 58mm !important;
            max-width: 58mm !important;
            margin: 0 !important;
            padding: 2mm !important;
            color: #000000 !important;
            background: #ffffff !important;
            box-shadow: none !important;
            border: none !important;
          }
          .thermal-copy-break {
            page-break-before: always !important;
            break-before: page !important;
            margin-top: 0 !important;
            border-top: none !important;
          }
          .a4-quote-sheet {
            width: 100% !important;
            padding: 0 !important;
            margin: 0 !important;
            border: none !important;
            box-shadow: none !important;
          }
          @page {
            margin: ${viewMode === "coupon" ? "0mm" : "10mm"};
            size: ${viewMode === "coupon" ? "58mm auto" : "A4 portrait"};
          }
        }
      `,
        }}
      />
    </div>
  );

  if (typeof document === "undefined") {
    return modalContent;
  }

  return createPortal(modalContent, document.body);
};
