import React, { useState, useEffect, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";
import {
  X,
  Printer,
  Download,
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
  exportOrderThermalReceiptPDF,
} from "../../utils/pdfGenerator";
import { resolvePublicOrderObservations } from "../../utils/orderNotes";
import {
  THERMAL_INNER_MARGIN_MM,
  THERMAL_OUTER_MARGIN_MM,
  THERMAL_PAPER_HEIGHT_MM,
  THERMAL_PAPER_WIDTH_MM,
  THERMAL_PIX_QR_SIZE_MM,
  THERMAL_SIDE_MARGIN_MM,
  THERMAL_VERTICAL_MARGIN_MM,
  getThermalPrintConfig,
} from "../../utils/thermalPrint";
import { OFFICIAL_COMPANY_ID, OFFICIAL_COMPANY_NAME } from "../../config/company";
import { computeOrderItemTotals } from "../../utils/addons";
import { getAdminAuthHeaders } from "../../utils/adminAuthHeader";
import { isOrderPixChargeValid, isValidPixEmvPayload } from "../../utils/orderRules";
import {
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
  const viewMode: "quote" | "coupon" = initialView ?? (autoPrint ? "coupon" : "quote");
  const [copies, setCopies] = useState<1 | 2>(() => getThermalPrintConfig().copies);
  const [pixQrCode, setPixQrCode] = useState<string | null>(null);
  const [pixQrDataUrl, setPixQrDataUrl] = useState<string | null>(null);
  const [pixAmount, setPixAmount] = useState<number | null>(null);
  const [qrReady, setQrReady] = useState(false);
  const [pdfAction, setPdfAction] = useState<"idle" | "download" | "share">("idle");
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [hasPrintedOnce, setHasPrintedOnce] = useState(false);

  const hasAutoPrintedRef = useRef(false);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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
  const canShowPixQr = useMemo(() => {
    const isSample = String(order?.id || "").toUpperCase() === "TESTE58MM" || orderCode === "TESTE58MM";
    const isCancelled =
      String(order?.status || "").toLowerCase() === "cancelled" ||
      String(order?.status || "").toLowerCase() === "cancelado";
    const isInvestment =
      Boolean((order as any)?.isInvestment) ||
      String((order as any)?.orderType || "").toLowerCase() === "investment";
    return (
      viewMode === "coupon" &&
      !isSample &&
      !isCancelled &&
      !isInvestment &&
      paymentInfo.tone !== "paid" &&
      financials.remainingAmount > 0.01
    );
  }, [viewMode, order, orderCode, paymentInfo.tone, financials.remainingAmount]);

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

  // Resolve real Mercado Pago PIX QR Code ONLY for open unpaid thermal coupons (never tracking URLs, never fake fallbacks)
  useEffect(() => {
    if (!canShowPixQr) {
      setPixQrCode(null);
      setPixQrDataUrl(null);
      setPixAmount(null);
      setQrReady(true);
      return;
    }

    let active = true;
    setQrReady(false);

    const fallbackTimer = setTimeout(() => {
      if (active) setQrReady(true);
    }, 3500);

    const renderEmvQr = async (emvPayload: string, amountValue: number) => {
      if (!isValidPixEmvPayload(emvPayload)) return false;
      const dataUrl = await QRCode.toDataURL(emvPayload.trim(), {
        width: 360,
        margin: 2,
        errorCorrectionLevel: "M",
        color: { dark: "#000000", light: "#FFFFFF" },
      });
      if (!active) return true;
      setPixQrCode(emvPayload.trim());
      setPixQrDataUrl(dataUrl);
      setPixAmount(amountValue);
      return true;
    };

    const resolvePix = async () => {
      try {
        // 1. Reuse already-loaded valid unexpired matching charge without calling backend
        if (isOrderPixChargeValid(order, financials.remainingAmount)) {
          await renderEmvQr(String(order.mpPixQrCode), financials.remainingAmount);
          return;
        }

        // 2. Ask backend to reuse or create a real MP PIX charge (protected by per-order lock)
        const orderRefId = String(order?.id || order?.code || "").trim();
        if (!orderRefId) return;

        const headers = await getAdminAuthHeaders(true);
        const resp = await fetch("/api/payment/order-pix", {
          method: "POST",
          headers,
          body: JSON.stringify({ orderId: orderRefId }),
        });
        if (!resp.ok) {
          if (active) {
            setPixQrCode(null);
            setPixQrDataUrl(null);
            setPixAmount(null);
          }
          return;
        }
        const data = await resp.json();
        if (data?.available && typeof data?.qrCode === "string" && isValidPixEmvPayload(data.qrCode)) {
          const amt =
            typeof data.amount === "number" && Number.isFinite(data.amount) && data.amount > 0.01
              ? data.amount
              : financials.remainingAmount;
          await renderEmvQr(data.qrCode, amt);
        } else if (active) {
          setPixQrCode(null);
          setPixQrDataUrl(null);
          setPixAmount(null);
        }
      } catch {
        if (active) {
          setPixQrCode(null);
          setPixQrDataUrl(null);
          setPixAmount(null);
        }
      } finally {
        clearTimeout(fallbackTimer);
        if (active) setQrReady(true);
      }
    };

    void resolvePix();
    return () => {
      active = false;
      clearTimeout(fallbackTimer);
    };
  }, [
    canShowPixQr,
    order?.id,
    order?.code,
    order?.mpPixQrCode,
    order?.mpPixAmount,
    order?.mpPixExpiresAt,
    order?.mpPixStatus,
    order?.mpPreferenceInvalidatedAt,
    financials.remainingAmount,
  ]);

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

  const handleDownloadThermalPdf = async () => {
    setPdfError(null);
    setPdfAction("download");
    try {
      const { pageCount } = await exportOrderThermalReceiptPDF(order, settings, {
        copies,
        pixQrCode,
        pixQrDataUrl,
        pixAmount,
      });
      appToast(
        `PDF térmico 58×210mm (#${orderCode}) gerado (${pageCount} ${
          pageCount === 1 ? "página" : "páginas"
        }).`,
        "success"
      );
    } catch (err: any) {
      console.error("[OrderReceiptModal] Erro ao baixar PDF térmico:", err);
      const message = err?.message || "Erro ao gerar PDF térmico 58×210mm.";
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
      style={{
        fontFamily: "Arial, Helvetica, sans-serif",
        width: `${THERMAL_PAPER_WIDTH_MM}mm`,
        padding: `${THERMAL_VERTICAL_MARGIN_MM}mm ${THERMAL_SIDE_MARGIN_MM}mm`,
        fontSize: "10pt",
        lineHeight: 1.25,
        color: "#000000",
        backgroundColor: "#FFFFFF",
      }}
      className={`thermal-58-sheet mx-auto box-border break-words ${
        copyIndex > 0 ? "thermal-copy-break mt-4 pt-2 border-t-2 border-dashed border-black" : ""
      }`}
    >
      {/* Header (atomic block) */}
      <div className="thermal-atomic-block text-center border-b border-dashed border-black pb-2 mb-2">
        <p className="font-bold uppercase leading-tight break-words" style={{ fontSize: "12pt" }}>
          {storeName}
        </p>
        {storePhone && (
          <p className="mt-1 leading-tight" style={{ fontSize: "9pt" }}>
            {storePhone}
          </p>
        )}
        <p
          className="font-bold uppercase mt-1.5 border border-black py-1 px-1 leading-tight"
          style={{ fontSize: "12pt" }}
        >
          RESUMO DO PEDIDO
        </p>
        <p className="uppercase mt-1 leading-tight" style={{ fontSize: "9pt" }}>
          Sem valor fiscal
        </p>
        {copies === 2 && (
          <p className="font-bold mt-1 leading-tight" style={{ fontSize: "9pt" }}>
            {copyIndex === 0 ? "VIA 1/2 — PRODUÇÃO" : "VIA 2/2 — CLIENTE"}
          </p>
        )}
      </div>

      {/* Order ID & Date */}
      <div className="thermal-atomic-block border-b border-dashed border-black pb-2 mb-2 space-y-0.5 text-center">
        <p className="font-bold leading-tight" style={{ fontSize: "12pt" }}>
          PEDIDO #{orderCode}
        </p>
        <p className="leading-tight" style={{ fontSize: "9pt" }}>
          DATA: {createdDateLabel}
        </p>
      </div>

      {/* Customer */}
      <div className="thermal-atomic-block border-b border-dashed border-black pb-2 mb-2 space-y-0.5 break-words">
        <p className="font-bold uppercase leading-tight" style={{ fontSize: "12pt" }}>
          CLIENTE
        </p>
        <p className="font-bold leading-snug" style={{ fontSize: "10pt" }}>
          {order?.customerName || "Cliente"}
        </p>
        {(order?.contact || (order as any)?.customerPhone) && (
          <p className="leading-snug" style={{ fontSize: "10pt" }}>
            TEL: {order?.contact || (order as any)?.customerPhone}
          </p>
        )}
      </div>

      {/* Items */}
      <div className="border-b border-dashed border-black pb-2 mb-2">
        <p
          className="thermal-section-heading font-bold uppercase mb-1.5 leading-tight"
          style={{ fontSize: "12pt" }}
        >
          PRODUTOS ({safeItems.length})
        </p>
        {safeItems.length === 0 ? (
          <p style={{ fontSize: "10pt" }}>Nenhum item informado.</p>
        ) : (
          <div className="space-y-2">
            {safeItems.map((item: any, idx: number) => {
              const totals = computeOrderItemTotals(item);
              const details = collectItemCustomizationLines(item);
              const name = String(item?.product_name || item?.name || "Produto").trim();
              return (
                <div
                  key={`t-item-${idx}`}
                  className={idx > 0 ? "border-t border-dashed border-black pt-1.5" : ""}
                >
                  <div className="thermal-atomic-block">
                    <p className="font-bold break-words leading-snug" style={{ fontSize: "10pt" }}>
                      {details.qty}x {name}
                    </p>
                    <div
                      className="flex flex-wrap justify-between items-baseline gap-x-1 mt-0.5 leading-snug"
                      style={{ fontSize: "9pt" }}
                    >
                      <span>Unit.: {formatCurrency(totals.baseUnitPrice)}</span>
                      <span className="font-bold whitespace-nowrap" style={{ fontSize: "10pt" }}>
                        {formatCurrency(totals.totalItem)}
                      </span>
                    </div>
                  </div>
                  {details.variationLines.map((line, vIdx) => (
                    <p
                      key={`v-${vIdx}`}
                      className="thermal-line-atomic break-words pl-1.5 leading-snug"
                      style={{ fontSize: "9pt" }}
                    >
                      - {line}
                    </p>
                  ))}
                  {details.addonLines.length > 0 && (
                    <div className="pl-1.5 mt-1">
                      <p
                        className="thermal-section-heading font-bold leading-tight"
                        style={{ fontSize: "9pt" }}
                      >
                        Adicionais:
                      </p>
                      {details.addonLines.map((addon, aIdx) => (
                        <div
                          key={`a-${aIdx}`}
                          className="thermal-line-atomic flex flex-wrap justify-between gap-x-1 leading-snug"
                          style={{ fontSize: "9pt" }}
                        >
                          <span className="break-words min-w-0">+ {addon.label}</span>
                          <span className="whitespace-nowrap shrink-0">
                            {formatCurrency(addon.value)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {details.personalizationList.length > 0 && (
                    <div className="pl-1.5 mt-1">
                      <p
                        className="thermal-section-heading font-bold leading-tight"
                        style={{ fontSize: "9pt" }}
                      >
                        Personalização ({details.personalizationList.length}):
                      </p>
                      {details.personalizationList.map((entry, pIdx) => (
                        <p
                          key={`p-${pIdx}`}
                          className="thermal-line-atomic break-words leading-snug"
                          style={{ fontSize: "9pt" }}
                        >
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
        <div
          className="border-b border-dashed border-black pb-2 mb-2 break-words space-y-0.5 leading-snug"
          style={{ fontSize: "10pt" }}
        >
          <p
            className="thermal-section-heading font-bold uppercase leading-tight"
            style={{ fontSize: "12pt" }}
          >
            PERSONALIZAÇÃO
          </p>
          {order?.customizationName && (
            <p className="thermal-line-atomic">Nome: {order.customizationName}</p>
          )}
          {customizationAge && <p className="thermal-line-atomic">Idade: {customizationAge}</p>}
          {order?.customizationTheme && (
            <p className="thermal-line-atomic">Tema: {order.customizationTheme}</p>
          )}
          {order?.customizationColors && (
            <p className="thermal-line-atomic">Cores: {order.customizationColors}</p>
          )}
          {order?.customizationArtText && (
            <p className="thermal-line-atomic">Texto arte: {order.customizationArtText}</p>
          )}
          {order?.customizationEventDate && (
            <p className="thermal-line-atomic">Evento: {order.customizationEventDate}</p>
          )}
          {order?.customizationNotes && (
            <p className="thermal-line-atomic">Notas: {order.customizationNotes}</p>
          )}
        </div>
      )}

      {/* Totals & Payment Status */}
      <div
        className="thermal-atomic-block border-b border-dashed border-black pb-2 mb-2 space-y-0.5 leading-snug"
        style={{ fontSize: "10pt" }}
      >
        <div className="flex flex-wrap justify-between gap-x-1">
          <span>SUBTOTAL:</span>
          <span className="whitespace-nowrap">{formatCurrency(financials.subtotal)}</span>
        </div>
        {financials.discount > 0 && (
          <div className="flex flex-wrap justify-between gap-x-1">
            <span>DESCONTO:</span>
            <span className="whitespace-nowrap">- {formatCurrency(financials.discount)}</span>
          </div>
        )}
        <div className="flex flex-wrap justify-between gap-x-1">
          <span>{financials.isPickup ? "RETIRADA:" : "FRETE:"}</span>
          <span className="whitespace-nowrap">
            {financials.isPickup
              ? financials.pickupFee > 0
                ? formatCurrency(financials.pickupFee)
                : "GRÁTIS"
              : formatCurrency(financials.shipping)}
          </span>
        </div>
        <div className="border-t-2 border-black pt-1 mt-1 flex flex-wrap justify-between items-baseline gap-x-1">
          <span className="font-bold" style={{ fontSize: "12pt" }}>
            TOTAL:
          </span>
          <span className="font-bold whitespace-nowrap" style={{ fontSize: "14pt" }}>
            {formatCurrency(financials.total)}
          </span>
        </div>
        <p className="font-bold pt-1 leading-snug" style={{ fontSize: "10pt" }}>
          PAGAMENTO: {paymentInfo.label}
        </p>
        {(paymentInfo.tone === "partial" || financials.paidAmount > 0.01) && (
          <div className="flex flex-wrap justify-between gap-x-1" style={{ fontSize: "9pt" }}>
            <span>QUITADO:</span>
            <span className="whitespace-nowrap">{formatCurrency(financials.paidAmount)}</span>
          </div>
        )}
        {financials.remainingAmount > 0.01 && (
          <div
            className="flex flex-wrap justify-between gap-x-1 font-bold"
            style={{ fontSize: "10pt" }}
          >
            <span>A PAGAR:</span>
            <span className="whitespace-nowrap">{formatCurrency(financials.remainingAmount)}</span>
          </div>
        )}
      </div>

      {/* Delivery / Pickup Forecast */}
      <div
        className="thermal-atomic-block border-b border-dashed border-black pb-2 mb-2 break-words space-y-0.5 leading-snug"
        style={{ fontSize: "10pt" }}
      >
        <p className="font-bold uppercase leading-tight" style={{ fontSize: "12pt" }}>
          {deliveryInfo.isPickup ? "RETIRADA" : "ENTREGA / ENVIO"}
        </p>
        <p>{deliveryInfo.typeLabel}</p>
        {deliveryInfo.productionLeadTimeLabel && (
          <p style={{ fontSize: "9pt" }}>Produção: {deliveryInfo.productionLeadTimeLabel}</p>
        )}
        <p className="font-bold">Previsão: {deliveryInfo.forecastLabel}</p>
        {deliveryInfo.addressLine && (
          <p style={{ fontSize: "9pt" }}>End.: {deliveryInfo.addressLine}</p>
        )}
      </div>

      {/* Observations */}
      {(() => {
        const publicObs = resolvePublicOrderObservations(order);
        if (!publicObs) return null;
        return (
          <div
            className="border-b border-dashed border-black pb-2 mb-2 break-words leading-snug"
            style={{ fontSize: "9pt" }}
          >
            <p
              className="thermal-section-heading font-bold uppercase leading-tight mb-0.5"
              style={{ fontSize: "12pt" }}
            >
              OBSERVAÇÕES
            </p>
            {publicObs.split(/\r?\n/).map((obsLine, oIdx) => (
              <p key={`obs-${oIdx}`} className="thermal-line-atomic break-words">
                {obsLine || "\u00A0"}
              </p>
            ))}
          </div>
        );
      })()}

      {/* Valid Mercado Pago PIX Payment QR Code (NEVER tracking URL, NEVER fake fallback) & Footer */}
      <div className="thermal-atomic-block text-center pt-1 flex flex-col items-center">
        {pixQrDataUrl && canShowPixQr && (
          <div className="w-full flex flex-col items-center border-b border-dashed border-black pb-2 mb-2">
            <img
              src={pixQrDataUrl}
              alt={`QR Code PIX do pedido ${orderCode}`}
              style={{
                width: `${THERMAL_PIX_QR_SIZE_MM}mm`,
                height: `${THERMAL_PIX_QR_SIZE_MM}mm`,
                backgroundColor: "#FFFFFF",
              }}
              className="block mx-auto"
            />
            <p className="font-bold mt-1.5 leading-tight" style={{ fontSize: "11pt" }}>
              PAGUE VIA PIX
            </p>
            <p className="font-bold mt-0.5 leading-tight" style={{ fontSize: "10pt" }}>
              Valor: {formatCurrency(pixAmount ?? financials.remainingAmount)}
            </p>
          </div>
        )}
        <p className="font-bold leading-tight" style={{ fontSize: "10pt" }}>
          #{orderCode}
        </p>
        <p className="mt-1 leading-snug break-words max-w-full" style={{ fontSize: "9pt" }}>
          {settings.receipt_footer || "Obrigado pela preferência!"}
        </p>
      </div>
    </div>
  );

  const modalContent = (
    <div
      className="thermal-print-portal-root fixed inset-0 z-[1200] flex items-center justify-center p-2 sm:p-4 bg-black/55 backdrop-blur-sm overflow-y-auto print:p-0 print:bg-white print:block"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-[#FAF8F5] w-full max-w-4xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh] print:max-h-none print:shadow-none print:w-full print:max-w-none print:rounded-none print:bg-white">
        {/* Toolbar (Never Printed) */}
        <div className="px-3 py-3 border-b border-[#E8DFCE] flex flex-wrap justify-between items-center gap-2 bg-white print:hidden sticky top-0 z-10">
          {/* Exclusive Document Title (no switcher between A4 Quote and 58mm Coupon) */}
          <div className="flex items-center gap-2 min-w-0">
            {viewMode === "coupon" ? (
              <Receipt size={17} className="text-[#0F2C59] shrink-0" />
            ) : (
              <FileText size={17} className="text-[#0F2C59] shrink-0" />
            )}
            <h2 className="text-[clamp(0.9rem,1.6vw,1.05rem)] font-bold text-[#0F2C59] whitespace-nowrap truncate">
              {viewMode === "coupon"
                ? `Cupom 58 mm — Pedido #${orderCode}`
                : `Orçamento A4 — Pedido #${orderCode}`}
            </h2>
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
                  onClick={handleDownloadThermalPdf}
                  disabled={pdfAction !== "idle"}
                  className="inline-flex items-center gap-1.5 h-9 px-3 bg-white hover:bg-[#F3ECDF] border border-[#DFD2BA] text-[#0F2C59] rounded-xl text-xs font-bold whitespace-nowrap disabled:opacity-60 transition-colors cursor-pointer"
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
                  onClick={() => triggerBrowserPrint(false)}
                  disabled={pdfAction !== "idle"}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 bg-[#0F2C59] hover:bg-[#163B74] text-white rounded-xl text-xs font-bold whitespace-nowrap disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Printer size={14} />
                  <span>{hasPrintedOnce ? "Reimprimir 58mm" : "Imprimir"}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => triggerBrowserPrint(false)}
                  disabled={pdfAction !== "idle"}
                  className="inline-flex items-center gap-1.5 h-9 px-3 bg-white hover:bg-[#F3ECDF] border border-[#DFD2BA] text-[#0F2C59] rounded-xl text-xs font-bold whitespace-nowrap disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Printer size={14} />
                  <span>Imprimir</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  disabled={pdfAction !== "idle"}
                  className="inline-flex items-center gap-1.5 h-9 px-3 bg-[#0F2C59] hover:bg-[#163B74] text-white rounded-xl text-xs font-bold whitespace-nowrap disabled:opacity-60 transition-colors cursor-pointer"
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
                  className="inline-flex items-center gap-1.5 h-9 px-3 bg-[#D4AF37] hover:bg-[#C29E2D] text-[#0F2C59] rounded-xl text-xs font-bold whitespace-nowrap disabled:opacity-60 transition-colors cursor-pointer"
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
              <div className="thermal-preview-frame bg-white shadow-md border border-[#E5DAC5] print:border-none print:shadow-none w-[58mm] min-h-[210mm] max-w-full print:min-h-0">
                {Array.from({ length: copies }).map((_, idx) => renderThermalCopy(idx))}
              </div>
              <p className="print:hidden text-[11px] text-[#1B2537]/65 text-center mt-3 max-w-md leading-relaxed">
                Formato: <strong>{THERMAL_PAPER_WIDTH_MM} × {THERMAL_PAPER_HEIGHT_MM} mm</strong> (retrato) •
                Margens laterais: <strong>{THERMAL_INNER_MARGIN_MM} mm</strong> (48 mm úteis) •
                Escala: <strong>100%</strong> • P&amp;B puro (#000 / #FFF).
                <br />
                Impressão automática usa o diálogo do navegador, exceto com{" "}
                <span className="font-mono font-bold">--kiosk-printing</span> ativo na estação.
              </p>
            </div>
          ) : (
            /* A4 COMMERCIAL QUOTE SHEET */
            <div className="a4-quote-sheet bg-white text-[#1B2537] border border-[#D8CEBC] shadow-sm print:border-none print:shadow-none mx-auto w-full p-4 sm:p-7 box-border">
              {/* Top Brand Accent Bar */}
              <div className="h-[3px] w-full bg-[#0F2C59] mb-4" />

              {/* Header */}
              <div className="flex flex-col sm:flex-row justify-between items-start gap-4 pb-4 border-b border-[#D4AF37]">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 min-w-0">
                  {storeLogo ? (
                    <div className="flex items-center shrink-0">
                      <ImageWithFallback
                        src={storeLogo}
                        alt={storeName}
                        className="h-14 sm:h-16 w-auto max-w-[220px] object-contain"
                      />
                    </div>
                  ) : (
                    <h1 className="text-[clamp(16px,2.2vw,22px)] font-bold text-[#0F2C59] whitespace-nowrap leading-tight">
                      {storeName}
                    </h1>
                  )}
                  {(storeCnpj || storePhone || storeEmail || storeAddress) && (
                    <div className="text-[11px] text-[#475569] space-y-0.5 leading-snug sm:border-l sm:border-[#E8DFCE] sm:pl-3 min-w-0">
                      {storeCnpj && <p>CNPJ: {storeCnpj}</p>}
                      {storePhone && <p>Contato: {storePhone}</p>}
                      {storeEmail && <p>E-mail: {storeEmail}</p>}
                      {storeAddress && <p>{storeAddress}</p>}
                    </div>
                  )}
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

              {/* Bottom Grid: Non-Fiscal Identification + Financial Summary (no internal/commercial notes block) */}
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-stretch">
                <div className="sm:col-span-3 border border-[#E2D9C8] bg-[#FCF9F3]/60 p-3 text-[10.5px] leading-relaxed flex flex-col justify-center">
                  <p className="text-[9.5px] font-bold uppercase tracking-wider text-[#A88334] border-b border-[#EFE8DA] pb-1 mb-1.5">
                    Documento sem valor fiscal
                  </p>
                  <p className="text-[#475569]">
                    {settings.receipt_footer ||
                      "Este orçamento é um documento comercial sem validade fiscal. Os prazos de produção iniciam após confirmação do pagamento conforme prazo informado."}
                  </p>
                </div>

                <div className="sm:col-span-2 border border-[#0F2C59]/30 bg-[#FCF9F3] p-3 text-[11px] space-y-1.5">
                  <div className="flex justify-between gap-2 text-[#475569]">
                    <span>Subtotal</span>
                    <span className="font-mono font-semibold whitespace-nowrap">
                      {formatCurrency(financials.subtotal)}
                    </span>
                  </div>
                  {financials.discount > 0 && (
                    <div className="flex justify-between gap-2 text-[#9F1239]">
                      <span>Desconto</span>
                      <span className="font-mono font-semibold whitespace-nowrap">
                        -{formatCurrency(financials.discount)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2 text-[#475569]">
                    <span>{financials.isPickup ? "Taxa de retirada" : "Frete"}</span>
                    <span className="font-mono font-semibold whitespace-nowrap">
                      {formatCurrency(financials.isPickup ? financials.pickupFee : financials.shipping)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 pt-2 mt-1 border-t border-[#0F2C59] text-[#0F2C59]">
                    <span className="font-bold uppercase tracking-wide text-xs">Total final</span>
                    <span className="font-mono font-bold text-base whitespace-nowrap">
                      {formatCurrency(financials.total)}
                    </span>
                  </div>
                  {paymentInfo.tone === "partial" && (
                    <div className="pt-1.5 border-t border-dotted border-[#D4AF37] text-[10px] space-y-0.5 text-[#475569]">
                      <div className="flex justify-between">
                        <span>Valor quitado (legado)</span>
                        <span className="font-mono">{formatCurrency(financials.paidAmount)}</span>
                      </div>
                      <div className="flex justify-between font-bold text-[#0F2C59]">
                        <span>Valor restante</span>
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
            color: ${viewMode === "coupon" ? "#000000" : "#1B2537"} !important;
            ${viewMode === "coupon" ? `width: ${THERMAL_PAPER_WIDTH_MM}mm !important;` : ""}
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            zoom: 1 !important;
          }
          body > *:not(.thermal-print-portal-root) {
            display: none !important;
          }
          .thermal-print-portal-root {
            position: static !important;
            inset: auto !important;
            display: block !important;
            width: ${viewMode === "coupon" ? `${THERMAL_PAPER_WIDTH_MM}mm` : "100%"} !important;
            max-width: ${viewMode === "coupon" ? `${THERMAL_PAPER_WIDTH_MM}mm` : "none"} !important;
            padding: 0 !important;
            margin: 0 !important;
            background: #ffffff !important;
            overflow: visible !important;
          }
          .thermal-print-portal-root > div {
            position: static !important;
            width: ${viewMode === "coupon" ? `${THERMAL_PAPER_WIDTH_MM}mm` : "100%"} !important;
            max-width: ${viewMode === "coupon" ? `${THERMAL_PAPER_WIDTH_MM}mm` : "none"} !important;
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
            width: ${viewMode === "coupon" ? `${THERMAL_PAPER_WIDTH_MM}mm` : "100%"} !important;
            max-width: ${viewMode === "coupon" ? `${THERMAL_PAPER_WIDTH_MM}mm` : "none"} !important;
            overflow: visible !important;
          }
          .thermal-preview-frame {
            width: ${THERMAL_PAPER_WIDTH_MM}mm !important;
            max-width: ${THERMAL_PAPER_WIDTH_MM}mm !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            border: none !important;
            box-shadow: none !important;
            background: #ffffff !important;
          }
          .thermal-58-sheet {
            width: ${THERMAL_PAPER_WIDTH_MM}mm !important;
            max-width: ${THERMAL_PAPER_WIDTH_MM}mm !important;
            min-width: ${THERMAL_PAPER_WIDTH_MM}mm !important;
            margin: 0 !important;
            padding: ${THERMAL_VERTICAL_MARGIN_MM}mm ${THERMAL_SIDE_MARGIN_MM}mm !important;
            box-sizing: border-box !important;
            font-family: Arial, Helvetica, sans-serif !important;
            color: #000000 !important;
            background: #FFFFFF !important;
            box-shadow: none !important;
            border: none !important;
            overflow: visible !important;
            font-size: 10pt !important;
            line-height: 1.25 !important;
            zoom: 1 !important;
          }
          .thermal-58-sheet,
          .thermal-58-sheet * {
            font-family: Arial, Helvetica, sans-serif !important;
            color: #000000 !important;
            background-color: #FFFFFF !important;
            border-color: #000000 !important;
            box-shadow: none !important;
            text-shadow: none !important;
            opacity: 1 !important;
          }
          .thermal-atomic-block {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          .thermal-line-atomic {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          .thermal-section-heading {
            break-after: avoid !important;
            page-break-after: avoid !important;
          }
          .thermal-copy-break {
            page-break-before: always !important;
            break-before: page !important;
            margin-top: 0 !important;
            padding-top: ${THERMAL_VERTICAL_MARGIN_MM}mm !important;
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
            margin: ${viewMode === "coupon" ? `${THERMAL_OUTER_MARGIN_MM}mm` : "10mm"};
            size: ${
              viewMode === "coupon"
                ? `${THERMAL_PAPER_WIDTH_MM}mm ${THERMAL_PAPER_HEIGHT_MM}mm`
                : "A4 portrait"
            };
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
