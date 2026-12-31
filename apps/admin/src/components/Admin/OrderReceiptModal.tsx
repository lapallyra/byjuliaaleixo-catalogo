import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  X,
  Printer,
  Download,
  Share2,
  Loader2,
  AlertCircle,
  FileText,
  Receipt,
  Mail,
  MapPin,
  Phone,
  Globe,
} from "lucide-react";
import { Customer, Order, SiteSettings } from "@lapallyra/contracts";
import {
  getAdminGlobalSettings,
  getAdminSiteSettings,
  getCustomerById,
} from "../../services/firebaseService";
import { formatOrderDateBR, safeFormat } from "@lapallyra/domain-rules";
import { formatCurrency } from "@lapallyra/domain-rules";
import { ImageWithFallback } from "../ImageWithFallback";
import { appToast } from "../AppDialogProvider";
import {
  buildOrderQuotePDF,
  buildOrderThermalReceiptPDF,
  exportOrderReceiptPDF,
  exportOrderThermalReceiptPDF,
} from "../../utils/pdfGenerator";
import { resolvePublicOrderObservations } from "@lapallyra/domain-rules";
import {
  THERMAL_BOTTOM_FEED_MM,
  THERMAL_INNER_MARGIN_MM,
  THERMAL_MIN_HEIGHT_MM,
  THERMAL_OUTER_MARGIN_MM,
  THERMAL_PAPER_WIDTH_MM,
  THERMAL_PIX_QR_SIZE_MM,
  THERMAL_SIDE_MARGIN_MM,
  THERMAL_VERTICAL_MARGIN_MM,
  computeThermalContinuousHeightMm,
  getThermalPrintConfig,
} from "../../utils/thermalPrint";
import { OFFICIAL_COMPANY_ID, OFFICIAL_COMPANY_NAME } from "@lapallyra/brand-tokens";
import { computeOrderItemTotals } from "@lapallyra/domain-rules";
import QRCode from "qrcode";
import {
  buildQuoteShareText,
  collectItemCustomizationLines,
  hasOrderIdentificationSnapshot,
  resolveOrderCode,
  resolveOrderCreatedDateLabel,
  resolveOrderCustomerDocumentInfo,
  resolveOrderDeliveryInfo,
  resolveOrderFinancials,
  resolveOrderPaymentStatusInfo,
  shouldShowStaticPixOnThermalReceipt,
} from "@lapallyra/domain-rules";
import { isOrderPixChargeValid } from "@lapallyra/domain-rules";
import {
  formatPixExpirationBR,
  requestOrderPixCharge,
} from "../../services/orderPixService";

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
  const [linkedCustomer, setLinkedCustomer] = useState<Customer | null>(null);
  const viewMode: "quote" | "coupon" = initialView ?? (autoPrint ? "coupon" : "quote");
  const [copies, setCopies] = useState<1 | 2>(() => getThermalPrintConfig().copies);
  const [thermalLogoError, setThermalLogoError] = useState(false);
  const [thermalPixError, setThermalPixError] = useState(false);
  const [pdfAction, setPdfAction] = useState<"idle" | "download" | "share">("idle");
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [hasPrintedOnce, setHasPrintedOnce] = useState(false);
  const [thermalHeightMm, setThermalHeightMm] = useState<number>(THERMAL_MIN_HEIGHT_MM);

  const hasAutoPrintedRef = useRef(false);
  const thermalPreviewRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
      }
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
  const clientDoc = useMemo(
    () => resolveOrderCustomerDocumentInfo(order, linkedCustomer),
    [order, linkedCustomer]
  );
  const safeItems = useMemo(() => (Array.isArray(order?.items) ? order.items : []), [order]);
  const storeName = settings.store_name || OFFICIAL_COMPANY_NAME;
  const storeCnpj = String(settings.store_cnpj || "").trim();
  const storePhone = String(
    (settings as any)?.whatsapp_number ||
      settings.store_contact ||
      (settings as any)?.store_phone ||
      (settings as any)?.store_whatsapp ||
      ""
  ).trim();
  const storeEmail = String(
    (settings as any)?.store_email || (settings as any)?.email || ""
  ).trim();
  const storeCityState = [settings.store_city, settings.store_state]
    .map((v) => String(v || "").trim())
    .filter(Boolean)
    .join(" / ");
  const storeSite = String(
    (settings as any)?.store_site ||
      (settings as any)?.store_website ||
      (settings as any)?.site_url ||
      (settings as any)?.website ||
      ""
  ).trim();
  const storeLogo = String(settings.store_logo || settings.logoUrl || "").trim();
  const storeIsotipo = String(settings.store_isotipo || "").trim();
  const emittedDateOnlyLabel = useMemo(() => safeFormat(new Date(), "dd/MM/yyyy"), []);
  const emittedTimeOnlyLabel = useMemo(() => safeFormat(new Date(), "HH:mm"), []);
  const quoteTermsText = String(
    settings.quote_footer || settings.templateQuote || settings.receipt_footer || ""
  ).trim();
  const quoteValidityLabel = useMemo(() => {
    const s = settings as Record<string, any>;
    const rawValidity = s?.quote_validity ?? s?.quoteValidity;
    const rawDays = s?.quote_validity_days ?? s?.quoteValidityDays;
    if (rawValidity && String(rawValidity).trim()) {
      const str = String(rawValidity).trim();
      return /validade/i.test(str) ? str : `Validade do orçamento: ${str}`;
    }
    if (rawDays !== undefined && rawDays !== null && String(rawDays).trim() !== "") {
      const num = Number(rawDays);
      if (Number.isFinite(num) && num > 0) {
        return `Validade do orçamento: ${Math.round(num)} ${Math.round(num) === 1 ? "dia" : "dias"}`;
      }
    }
    return "";
  }, [settings]);
  const customizationAge = String((order as any)?.customizationAge || "").trim();
  const isEligibleForIndividualPix = useMemo(() => {
    if (viewMode !== "coupon") return false;
    const statusNorm = String(order?.status || "").toLowerCase().trim();
    const opType = String(order?.operationType || "").toLowerCase().trim();
    return (
      financials.remainingAmount > 0.01 &&
      paymentInfo.tone !== "paid" &&
      statusNorm !== "cancelled" &&
      statusNorm !== "cancelado" &&
      statusNorm !== "quote" &&
      opType !== "investment"
    );
  }, [viewMode, order?.status, order?.operationType, financials.remainingAmount, paymentInfo.tone]);

  const [individualPix, setIndividualPix] = useState<{
    qrCode: string;
    amount: number;
    expiresAt?: string;
    paymentId?: string;
  } | null>(() => {
    if (
      order &&
      isOrderPixChargeValid(order, resolveOrderFinancials(order).remainingAmount)
    ) {
      return {
        qrCode: String(order.mpPixQrCode || ""),
        amount: Number(order.mpPixAmount || resolveOrderFinancials(order).remainingAmount),
        expiresAt: order.mpPixExpiresAt ? String(order.mpPixExpiresAt) : undefined,
        paymentId: order.mpPixPaymentId ? String(order.mpPixPaymentId) : undefined,
      };
    }
    return null;
  });
  const [individualPixDataUrl, setIndividualPixDataUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!isEligibleForIndividualPix) {
      setIndividualPix(null);
      return;
    }

    if (isOrderPixChargeValid(order, financials.remainingAmount)) {
      setIndividualPix({
        qrCode: String(order.mpPixQrCode || ""),
        amount: Number(order.mpPixAmount || financials.remainingAmount),
        expiresAt: order.mpPixExpiresAt ? String(order.mpPixExpiresAt) : undefined,
        paymentId: order.mpPixPaymentId ? String(order.mpPixPaymentId) : undefined,
      });
      return;
    }

    const targetOrderId = String(order?.id || order?.code || "").trim();
    if (!targetOrderId) {
      setIndividualPix(null);
      return;
    }

    let active = true;
    requestOrderPixCharge({
      orderId: targetOrderId,
      isAdmin: true,
    })
      .then((res) => {
        if (!active) return;
        if (res.success && res.available && res.qrCode && !res.alreadyPaid) {
          setIndividualPix({
            qrCode: res.qrCode,
            amount: Number(res.amount || financials.remainingAmount),
            expiresAt: res.expiresAt,
            paymentId: res.paymentId,
          });
        } else {
          setIndividualPix(null);
        }
      })
      .catch(() => {
        if (active) setIndividualPix(null);
      });

    return () => {
      active = false;
    };
  }, [
    isEligibleForIndividualPix,
    order?.id,
    order?.code,
    order?.mpPixQrCode,
    order?.mpPixAmount,
    order?.mpPixExpiresAt,
    order?.mpPixStatus,
    order?.mpPixPaymentId,
    financials.remainingAmount,
  ]);

  useEffect(() => {
    if (!individualPix?.qrCode) {
      setIndividualPixDataUrl(null);
      return;
    }
    let active = true;
    QRCode.toDataURL(individualPix.qrCode, {
      width: 320,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#000000", light: "#FFFFFF" },
    })
      .then((url) => {
        if (active) setIndividualPixDataUrl(url);
      })
      .catch(() => {
        if (active) setIndividualPixDataUrl(null);
      });

    return () => {
      active = false;
    };
  }, [individualPix?.qrCode]);

  const isIndividualPixActive = useMemo(() => {
    if (!isEligibleForIndividualPix || !individualPix?.qrCode || !individualPixDataUrl) {
      return false;
    }
    if (individualPix.expiresAt) {
      const expMs = Date.parse(individualPix.expiresAt);
      if (!Number.isFinite(expMs) || expMs <= Date.now() + 60 * 1000) {
        return false;
      }
    }
    return true;
  }, [isEligibleForIndividualPix, individualPix, individualPixDataUrl]);

  const individualPixExpiryLabel = useMemo(() => {
    if (!individualPix?.expiresAt) return "";
    const formatted = formatPixExpirationBR(individualPix.expiresAt);
    return formatted === "—" ? "" : formatted;
  }, [individualPix?.expiresAt]);

  const staticPixEligibility = useMemo(
    () =>
      viewMode === "coupon"
        ? shouldShowStaticPixOnThermalReceipt(order, settings)
        : { allowed: false, qrUrl: null, amountDue: 0 },
    [viewMode, order, settings]
  );
  const canShowStaticPix =
    !isIndividualPixActive &&
    staticPixEligibility.allowed &&
    Boolean(staticPixEligibility.qrUrl) &&
    !thermalPixError;

  const thermalPdfPixOptions = useMemo(
    () =>
      isIndividualPixActive && individualPix && individualPixDataUrl
        ? {
            pixQrCode: individualPix.qrCode,
            pixQrDataUrl: individualPixDataUrl,
            pixAmount: individualPix.amount,
            pixExpiresAt: individualPix.expiresAt || null,
            pixSource: "individual" as const,
          }
        : {},
    [isIndividualPixActive, individualPix, individualPixDataUrl]
  );

  useEffect(() => {
    setThermalLogoError(false);
  }, [storeLogo]);

  useEffect(() => {
    setThermalPixError(false);
  }, [staticPixEligibility.qrUrl]);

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
          getAdminSiteSettings(OFFICIAL_COMPANY_ID).catch(() => null),
          getAdminGlobalSettings().catch(() => null),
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

  // For legacy orders lacking a saved identification snapshot, fetch ONLY by exact customerId.
  useEffect(() => {
    const cid = String(order?.customerId || "").trim();
    if (!cid || hasOrderIdentificationSnapshot(order)) {
      setLinkedCustomer(null);
      return;
    }
    let active = true;
    getCustomerById(cid)
      .then((customer) => {
        if (!active) return;
        setLinkedCustomer(customer && customer.id === cid ? customer : null);
      })
      .catch(() => {
        if (active) setLinkedCustomer(null);
      });
    return () => {
      active = false;
    };
  }, [
    order?.customerId,
    order?.customerPersonType,
    order?.customerLegalName,
    order?.customerTradeName,
    order?.customerResponsibleName,
    order?.customerResponsibleContact,
  ]);

  const measureThermalHeight = useCallback((): number => {
    const el = thermalPreviewRef.current;
    if (!el) return thermalHeightMm;
    const rect = el.getBoundingClientRect();
    const pxPerMm = rect.width > 0 ? rect.width / THERMAL_PAPER_WIDTH_MM : 96 / 25.4;
    const contentPx = Math.max(rect.height, el.scrollHeight);
    if (contentPx <= 0 || pxPerMm <= 0) return thermalHeightMm;
    const nextHeightMm = computeThermalContinuousHeightMm(contentPx / pxPerMm, 0);
    setThermalHeightMm((prev) => (prev === nextHeightMm ? prev : nextHeightMm));
    return nextHeightMm;
  }, [thermalHeightMm]);

  useEffect(() => {
    if (viewMode !== "coupon") return;
    const el = thermalPreviewRef.current;
    if (!el) return;

    const rafId = window.requestAnimationFrame(() => {
      measureThermalHeight();
    });

    if (typeof ResizeObserver === "undefined") {
      return () => window.cancelAnimationFrame(rafId);
    }

    const observer = new ResizeObserver(() => {
      measureThermalHeight();
    });
    observer.observe(el);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [
    viewMode,
    copies,
    settingsLoaded,
    order,
    thermalLogoError,
    thermalPixError,
    individualPixDataUrl,
    individualPix?.expiresAt,
    measureThermalHeight,
  ]);

  const triggerBrowserPrint = (isAuto = false) => {
    try {
      if (viewMode === "coupon") {
        measureThermalHeight();
      }
      setHasPrintedOnce(true);
      if (isAuto) {
        appToast(
          `Diálogo de impressão aberto para o cupom contínuo 58mm (#${orderCode}). Confirme ou ative --kiosk-printing para saída silenciosa.`,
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
  }, [autoPrint, viewMode, settingsLoaded]);

  const handleDownloadPdf = async () => {
    setPdfError(null);
    setPdfAction("download");
    try {
      await exportOrderReceiptPDF(order, settings, linkedCustomer);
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
      const { heightMm } = await exportOrderThermalReceiptPDF(order, settings, {
        copies,
        linkedCustomer,
        ...thermalPdfPixOptions,
      });
      appToast(
        `PDF térmico contínuo (${THERMAL_PAPER_WIDTH_MM} × ${Math.round(heightMm)} mm, #${orderCode}) gerado.`,
        "success"
      );
    } catch (err: any) {
      console.error("[OrderReceiptModal] Erro ao baixar PDF térmico:", err);
      const message = err?.message || "Erro ao gerar PDF térmico contínuo 58mm.";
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
      const { blob, filename } = await buildOrderQuotePDF(order, settings, linkedCustomer);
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

  const handleShareThermalPdf = async () => {
    setPdfError(null);
    setPdfAction("share");
    try {
      const { blob, filename } = await buildOrderThermalReceiptPDF(order, settings, {
        copies,
        linkedCustomer,
        ...thermalPdfPixOptions,
      });
      const shareText = buildQuoteShareText(order, settings).replace(
        "ORÇAMENTO — DOCUMENTO SEM VALOR FISCAL",
        "CUPOM NÃO FISCAL — RESUMO DO PEDIDO"
      );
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
          title: `Cupom 58mm Pedido #${orderCode}`,
          text: shareText,
          files: [file],
        });
        return;
      }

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
          "PDF térmico baixado e resumo copiado para a área de transferência.",
          "success"
        );
      } else {
        appToast("PDF térmico baixado para compartilhamento manual.", "info");
      }
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      console.error("[OrderReceiptModal] Erro ao compartilhar PDF térmico:", err);
      const message = err?.message || "Não foi possível compartilhar o cupom térmico.";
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
        paddingTop: `${THERMAL_VERTICAL_MARGIN_MM}mm`,
        paddingRight: `${THERMAL_SIDE_MARGIN_MM}mm`,
        paddingLeft: `${THERMAL_SIDE_MARGIN_MM}mm`,
        paddingBottom:
          copyIndex === copies - 1
            ? `${THERMAL_VERTICAL_MARGIN_MM + THERMAL_BOTTOM_FEED_MM}mm`
            : `${THERMAL_VERTICAL_MARGIN_MM}mm`,
        fontSize: "10pt",
        lineHeight: 1.25,
        color: "#000000",
        backgroundColor: "#FFFFFF",
      }}
      className={`thermal-58-sheet mx-auto box-border break-words ${
        copyIndex > 0 ? "thermal-copy-divider" : ""
      }`}
    >
      {copyIndex > 0 && (
        <div className="thermal-cut-marker text-center py-1.5 mb-2 border-y border-dashed border-black">
          <span className="font-bold uppercase tracking-wider" style={{ fontSize: "9pt" }}>
            CORTE AQUI
          </span>
        </div>
      )}
      {/* Header */}
      <div className="thermal-section text-center border-b border-dashed border-black pb-2 mb-2">
        {storeLogo && !thermalLogoError && (
          <img
            src={storeLogo}
            alt={storeName}
            loading="eager"
            decoding="sync"
            referrerPolicy="no-referrer"
            onLoad={() => measureThermalHeight()}
            onError={() => {
              setThermalLogoError(true);
              measureThermalHeight();
            }}
            className="thermal-store-logo block mx-auto mb-1.5 max-w-[42mm] max-h-[14mm] w-auto h-auto object-contain"
            style={{ filter: "grayscale(100%) contrast(175%)" }}
          />
        )}
        <p className="font-bold uppercase leading-tight break-words" style={{ fontSize: "12pt" }}>
          {storeName}
        </p>
        {storeCnpj && (
          <p className="mt-0.5 leading-tight break-words" style={{ fontSize: "9pt" }}>
            CNPJ: {storeCnpj}
          </p>
        )}
        {storePhone && (
          <p className="mt-0.5 leading-tight break-words" style={{ fontSize: "9pt" }}>
            {storePhone}
          </p>
        )}
        <p
          className="font-bold uppercase mt-1.5 border border-black py-1 px-1 leading-tight"
          style={{ fontSize: "11pt" }}
        >
          CUPOM NÃO FISCAL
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
        {clientDoc.isPJ ? (
          <>
            <p className="font-bold leading-snug" style={{ fontSize: "10pt" }}>
              {clientDoc.tradeName || clientDoc.legalName || clientDoc.displayName}
            </p>
            {clientDoc.tradeName && clientDoc.legalName && (
              <p className="leading-snug" style={{ fontSize: "9pt" }}>
                Razão: {clientDoc.legalName}
              </p>
            )}
            {clientDoc.formattedCnpj && (
              <p className="leading-snug" style={{ fontSize: "9pt" }}>
                CNPJ: {clientDoc.formattedCnpj}
              </p>
            )}
            {clientDoc.responsibleName && (
              <p className="leading-snug" style={{ fontSize: "9pt" }}>
                Resp.: {clientDoc.responsibleName}
              </p>
            )}
            {clientDoc.contact && (
              <p className="leading-snug" style={{ fontSize: "9pt" }}>
                TEL: {clientDoc.contact}
              </p>
            )}
          </>
        ) : (
          <>
            <p className="font-bold leading-snug" style={{ fontSize: "10pt" }}>
              {clientDoc.displayName === "Cliente não informado" ? "Cliente" : clientDoc.displayName}
            </p>
            {clientDoc.contact && (
              <p className="leading-snug" style={{ fontSize: "10pt" }}>
                TEL: {clientDoc.contact}
              </p>
            )}
          </>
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
            <p className="thermal-line-atomic">
              Evento: {formatOrderDateBR(order.customizationEventDate) || order.customizationEventDate}
            </p>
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
        <div className="flex flex-wrap justify-between gap-x-1">
          <span>DESCONTO:</span>
          <span className="whitespace-nowrap">
            {financials.discount > 0 ? `- ${formatCurrency(financials.discount)}` : formatCurrency(0)}
          </span>
        </div>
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
        {(paymentInfo.tone === "partial" || financials.paidAmount > 0.01) && (
          <div className="flex flex-wrap justify-between gap-x-1 pt-0.5" style={{ fontSize: "9pt" }}>
            <span>VALOR QUITADO:</span>
            <span className="whitespace-nowrap">{formatCurrency(financials.paidAmount)}</span>
          </div>
        )}
        {financials.remainingAmount > 0.01 && (
          <div
            className="flex flex-wrap justify-between gap-x-1 font-bold"
            style={{ fontSize: "10pt" }}
          >
            <span>SALDO PENDENTE:</span>
            <span className="whitespace-nowrap">{formatCurrency(financials.remainingAmount)}</span>
          </div>
        )}
        <p className="font-bold pt-1 leading-snug" style={{ fontSize: "10pt" }}>
          SITUAÇÃO: {paymentInfo.label}
        </p>
      </div>

      {/* Individual Mercado Pago PIX QR Code (preferred) or Static PIX PNG fallback */}
      {isIndividualPixActive && individualPix && individualPixDataUrl ? (
        <div className="thermal-section thermal-pix-qr-box w-full flex flex-col items-center text-center border-b border-dashed border-black pb-2.5 mb-2">
          <p className="font-bold uppercase leading-tight mb-0.5" style={{ fontSize: "12pt" }}>
            PAGUE VIA PIX
          </p>
          <p className="leading-tight mb-1.5" style={{ fontSize: "8.5pt" }}>
            PIX Individual - Mercado Pago
          </p>
          <div
            className="flex items-center justify-center bg-white"
            style={{
              width: `${THERMAL_PIX_QR_SIZE_MM}mm`,
              height: `${THERMAL_PIX_QR_SIZE_MM}mm`,
              backgroundColor: "#FFFFFF",
            }}
          >
            <img
              src={individualPixDataUrl}
              alt={`QR Code PIX individual do pedido ${orderCode}`}
              loading="eager"
              decoding="sync"
              onLoad={() => measureThermalHeight()}
              className="thermal-pix-qr-img block max-w-full max-h-full w-auto h-auto object-contain"
              style={{
                backgroundColor: "#FFFFFF",
                imageRendering: "pixelated",
                opacity: 1,
                filter: "none",
              }}
            />
          </div>
          <p className="font-bold uppercase mt-1.5 leading-tight" style={{ fontSize: "10pt" }}>
            VALOR A PAGAR
          </p>
          <p className="font-bold mt-0.5 leading-tight" style={{ fontSize: "14pt" }}>
            {formatCurrency(individualPix.amount)}
          </p>
          {individualPixExpiryLabel && (
            <p className="mt-1 leading-tight" style={{ fontSize: "8.5pt" }}>
              Válido até: {individualPixExpiryLabel}
            </p>
          )}
        </div>
      ) : (
        canShowStaticPix &&
        staticPixEligibility.qrUrl && (
          <div className="thermal-section thermal-pix-qr-box w-full flex flex-col items-center text-center border-b border-dashed border-black pb-2.5 mb-2">
            <p className="font-bold uppercase leading-tight mb-1.5" style={{ fontSize: "12pt" }}>
              PAGUE VIA PIX
            </p>
            <div
              className="flex items-center justify-center bg-white"
              style={{
                width: `${THERMAL_PIX_QR_SIZE_MM}mm`,
                height: `${THERMAL_PIX_QR_SIZE_MM}mm`,
                backgroundColor: "#FFFFFF",
              }}
            >
              <img
                src={staticPixEligibility.qrUrl}
                alt={`QR Code PIX estático do pedido ${orderCode}`}
                loading="eager"
                decoding="sync"
                referrerPolicy="no-referrer"
                onLoad={() => measureThermalHeight()}
                onError={() => {
                  setThermalPixError(true);
                  measureThermalHeight();
                }}
                className="thermal-pix-qr-img block max-w-full max-h-full w-auto h-auto object-contain"
                style={{
                  backgroundColor: "#FFFFFF",
                  imageRendering: "pixelated",
                  opacity: 1,
                  filter: "none",
                }}
              />
            </div>
            <p className="font-bold uppercase mt-1.5 leading-tight" style={{ fontSize: "10pt" }}>
              VALOR A PAGAR
            </p>
            <p className="font-bold mt-0.5 leading-tight" style={{ fontSize: "14pt" }}>
              {formatCurrency(staticPixEligibility.amountDue)}
            </p>
          </div>
        )
      )}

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

      {/* Footer */}
      <div className="thermal-atomic-block text-center pt-1 flex flex-col items-center">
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
                  onClick={() => triggerBrowserPrint(false)}
                  disabled={pdfAction !== "idle"}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 bg-[#0F2C59] hover:bg-[#163B74] text-white rounded-xl text-xs font-bold whitespace-nowrap disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Printer size={14} />
                  <span>{hasPrintedOnce ? "Reimprimir 58mm" : "Imprimir"}</span>
                </button>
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
                  onClick={handleShareThermalPdf}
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
              <div
                ref={thermalPreviewRef}
                className="thermal-preview-frame bg-white shadow-md border border-[#E5DAC5] print:border-none print:shadow-none w-[58mm] h-auto max-w-full"
              >
                {Array.from({ length: copies }).map((_, idx) => renderThermalCopy(idx))}
              </div>
              <p className="print:hidden text-[11px] text-[#1B2537]/65 text-center mt-3 max-w-md leading-relaxed">
                Formato contínuo: <strong>{THERMAL_PAPER_WIDTH_MM} × {Math.round(thermalHeightMm)} mm</strong> (altura dinâmica) •
                Margens laterais: <strong>{THERMAL_INNER_MARGIN_MM} mm</strong> (48 mm úteis) •
                Avanço p/ corte: <strong>{THERMAL_BOTTOM_FEED_MM} mm</strong> •
                Escala: <strong>100%</strong> • P&amp;B puro (#000 / #FFF).
                <br />
                Configure a impressora para <strong>bobina contínua / altura automática</strong> sem margens externas.
                Para impressão silenciosa, ative{" "}
                <span className="font-mono font-bold">--kiosk-printing</span> na estação.
              </p>
            </div>
          ) : (
            /* A4 EDITORIAL COMMERCIAL QUOTE SHEET (210 × 297 mm) */
            <div
              className="a4-quote-sheet bg-white text-[#1B2537] border border-[#D8CEBC] print:border-none mx-auto w-full max-w-[210mm] min-h-[297mm] print:min-h-0 box-border flex flex-row items-stretch"
              style={{ fontFamily: "'Poppins', sans-serif" }}
            >
              {/* Left Editorial Sidebar */}
              <aside className="a4-quote-sidebar w-[46mm] shrink-0 flex flex-col items-center px-[3mm] pb-[10mm] box-border">
                {/* Top Royal Blue vertical block with rounded bottom corners */}
                <div className="w-[34mm] h-[44mm] bg-[#0F2C59] rounded-b-[11mm] flex items-center justify-center px-[3.5mm] py-[5mm] shrink-0">
                  {storeIsotipo ? (
                    <ImageWithFallback
                      src={storeIsotipo}
                      alt={storeName}
                      className="max-w-[21mm] max-h-[22mm] w-auto h-auto object-contain"
                    />
                  ) : (
                    <div
                      aria-hidden="true"
                      className="w-[9mm] h-[9mm] border border-[#D4AF37] rotate-45"
                    />
                  )}
                </div>

                {/* Real Configured Contact Entries */}
                {(storeEmail || storeCityState || storePhone || storeSite) && (
                  <div className="w-full flex flex-col items-center gap-[4mm] mt-[7mm] text-center text-[#526075] text-[8.5pt] leading-[1.28]">
                    {storeEmail && (
                      <div className="flex flex-col items-center gap-[1.2mm] w-full">
                        <Mail className="w-[3.8mm] h-[3.8mm] text-[#A88334] shrink-0" strokeWidth={1.6} />
                        <span className="break-words w-full [overflow-wrap:anywhere]">{storeEmail}</span>
                      </div>
                    )}
                    {storeCityState && (
                      <div className="flex flex-col items-center gap-[1.2mm] w-full">
                        <MapPin className="w-[3.8mm] h-[3.8mm] text-[#A88334] shrink-0" strokeWidth={1.6} />
                        <span className="break-words w-full">{storeCityState}</span>
                      </div>
                    )}
                    {storePhone && (
                      <div className="flex flex-col items-center gap-[1.2mm] w-full">
                        <Phone className="w-[3.8mm] h-[3.8mm] text-[#A88334] shrink-0" strokeWidth={1.6} />
                        <span className="break-words w-full">{storePhone}</span>
                      </div>
                    )}
                    {storeSite && (
                      <div className="flex flex-col items-center gap-[1.2mm] w-full">
                        <Globe className="w-[3.8mm] h-[3.8mm] text-[#A88334] shrink-0" strokeWidth={1.6} />
                        <span className="break-words w-full [overflow-wrap:anywhere]">{storeSite}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Decorative Vertical Gold Line */}
                <div className="flex-1 min-h-[12mm] flex flex-col items-center mt-[6mm]" aria-hidden="true">
                  <span className="w-[1.6mm] h-[1.6mm] rounded-full bg-[#D4AF37] shrink-0" />
                  <span className="w-[0.4mm] flex-1 bg-[#D4AF37]" />
                  <span className="w-[1.6mm] h-[1.6mm] rounded-full bg-[#D4AF37] shrink-0" />
                </div>
              </aside>

              {/* Main Editorial Content Area */}
              <main className="a4-quote-main flex-1 min-w-0 pt-[9mm] pr-[9mm] pb-[10mm] pl-[5mm] flex flex-col box-border">
                {/* Centered PNG Logo + CNPJ */}
                <header className="flex flex-col items-center text-center pb-[3mm] border-b border-[#D4AF37]">
                  {storeLogo ? (
                    <ImageWithFallback
                      src={storeLogo}
                      alt={storeName}
                      className="max-h-[19mm] max-w-[74mm] w-auto h-auto object-contain"
                    />
                  ) : (
                    <h1 className="text-[15pt] font-bold text-[#0F2C59] leading-tight">
                      {storeName}
                    </h1>
                  )}
                  {storeCnpj && (
                    <p className="text-[8.5pt] text-[#526075] mt-[1.5mm]">
                      CNPJ: {storeCnpj}
                    </p>
                  )}
                </header>

                {/* Order Details (clean editorial layout — no admin cards) */}
                <section className="flex items-start justify-between gap-[5mm] mt-[4.5mm]">
                  <div className="min-w-0 flex-1 space-y-[1mm] text-[9pt] leading-[1.32] text-[#1B2537]">
                    {clientDoc.isPJ ? (
                      <>
                        {clientDoc.legalName && (
                          <p className="break-words">
                            <span className="font-bold text-[#0F2C59]">Razão social:</span>{" "}
                            {clientDoc.legalName}
                          </p>
                        )}
                        {clientDoc.tradeName && (
                          <p className="break-words">
                            <span className="font-bold text-[#0F2C59]">Fantasia / Depto:</span>{" "}
                            {clientDoc.tradeName}
                          </p>
                        )}
                        {!clientDoc.legalName && !clientDoc.tradeName && (
                          <p className="break-words">
                            <span className="font-bold text-[#0F2C59]">Cliente:</span>{" "}
                            {clientDoc.displayName}
                          </p>
                        )}
                        {clientDoc.formattedCnpj && (
                          <p className="break-words">
                            <span className="font-bold text-[#0F2C59]">CNPJ:</span>{" "}
                            {clientDoc.formattedCnpj}
                          </p>
                        )}
                        {clientDoc.responsibleName && (
                          <p className="break-words">
                            <span className="font-bold text-[#0F2C59]">Responsável:</span>{" "}
                            {clientDoc.responsibleName}
                          </p>
                        )}
                        {clientDoc.contact && (
                          <p className="break-words">
                            <span className="font-bold text-[#0F2C59]">Contato:</span>{" "}
                            {clientDoc.contact}
                          </p>
                        )}
                      </>
                    ) : (
                      <>
                        <p className="break-words">
                          <span className="font-bold text-[#0F2C59]">Cliente:</span>{" "}
                          {clientDoc.displayName}
                        </p>
                        {clientDoc.contact && (
                          <p className="break-words">
                            <span className="font-bold text-[#0F2C59]">Contato:</span>{" "}
                            {clientDoc.contact}
                          </p>
                        )}
                      </>
                    )}
                    {(deliveryInfo.isPickup || deliveryInfo.addressLine) && (
                      <p className="break-words">
                        <span className="font-bold text-[#0F2C59]">Endereço:</span>{" "}
                        {deliveryInfo.isPickup ? "Retirada no ateliê" : deliveryInfo.addressLine}
                      </p>
                    )}
                  </div>

                  <div className="shrink-0 text-right leading-tight">
                    <p className="text-[8.5pt] font-bold uppercase tracking-wider text-[#A88334]">
                      Pedido
                    </p>
                    <p className="text-[11.5pt] font-bold text-[#0F2C59] mt-[0.5mm]">
                      #{orderCode}
                    </p>
                    {deliveryInfo.forecastLabel && deliveryInfo.forecastLabel !== "A combinar" && (
                      <p className="text-[8.5pt] text-[#526075] mt-[1mm]">
                        {deliveryInfo.isPickup ? "Retirada" : "Prazo"}: {deliveryInfo.forecastLabel}
                      </p>
                    )}
                  </div>
                </section>

                {/* Main Title "Orçamento" exclusively in Mea Culpa */}
                <div className="my-[4.5mm] text-center">
                  <h2
                    className="text-[40pt] font-normal text-[#0F2C59] leading-[1.02]"
                    style={{ fontFamily: "'Mea Culpa', cursive" }}
                  >
                    Orçamento
                  </h2>
                </div>

                {/* Royal Blue Banner — Produtos e Serviços */}
                <div className="bg-[#0F2C59] rounded-[1.2mm] py-[1.8mm] px-[3.5mm] text-center mb-[1.2mm]">
                  <h3 className="text-[11pt] font-bold text-[#D4AF37] leading-snug">
                    Produtos e Serviços
                  </h3>
                </div>

                {/* 4-Column Table (no CÓDIGO column) */}
                <div className="w-full overflow-x-auto print:overflow-visible">
                  <table className="a4-quote-table w-full border-collapse text-[9.5pt]">
                    <thead>
                      <tr className="bg-[#F3ECDF] text-[#0F2C59] border-b-[1.5px] border-[#D4AF37]">
                        <th className="py-[2.5mm] px-[2.2mm] text-left font-bold uppercase text-[9pt] tracking-wide">
                          DESCRIÇÃO
                        </th>
                        <th className="py-[2.5mm] px-[2.2mm] text-center font-bold uppercase text-[9pt] tracking-wide w-[16mm]">
                          QTD
                        </th>
                        <th className="py-[2.5mm] px-[2.2mm] text-right font-bold uppercase text-[9pt] tracking-wide w-[28mm] whitespace-nowrap">
                          VLR. UNIT.
                        </th>
                        <th className="py-[2.5mm] px-[2.2mm] text-right font-bold uppercase text-[9pt] tracking-wide w-[28mm] whitespace-nowrap">
                          SUBTOTAL
                        </th>
                      </tr>
                    </thead>
                    {safeItems.length === 0 ? (
                      <tbody>
                        <tr className="border-b border-[#E2D9C8]">
                          <td colSpan={4} className="py-[5mm] px-[2.2mm] text-center text-[#64748B]">
                            Nenhum item cadastrado neste pedido.
                          </td>
                        </tr>
                      </tbody>
                    ) : (
                      safeItems.map((item: any, idx: number) => {
                        const totals = computeOrderItemTotals(item);
                        const details = collectItemCustomizationLines(item);
                        const title = String(
                          item?.product_name || item?.title || item?.name || "Produto personalizado"
                        ).trim();
                        const hasDetails =
                          details.variationLines.length > 0 ||
                          details.addonLines.length > 0 ||
                          details.personalizationList.length > 0;
                        return (
                          <tbody key={`q-item-${idx}`} className="a4-quote-item-group">
                            <tr className={hasDetails ? "" : "border-b border-[#E2D9C8]"}>
                              <td className="pt-[3mm] pb-[1mm] px-[2.2mm] align-top font-bold text-[10pt] text-[#0F2C59] break-words leading-snug">
                                {title}
                              </td>
                              <td className="pt-[3mm] pb-[1mm] px-[2.2mm] align-top text-center font-bold text-[10pt] text-[#1B2537] whitespace-nowrap">
                                {totals.itemQty}
                              </td>
                              <td className="pt-[3mm] pb-[1mm] px-[2.2mm] align-top text-right font-bold text-[10pt] text-[#1B2537] whitespace-nowrap">
                                {formatCurrency(totals.baseUnitPrice)}
                              </td>
                              <td className="pt-[3mm] pb-[1mm] px-[2.2mm] align-top text-right font-bold text-[10pt] text-[#0F2C59] whitespace-nowrap">
                                {formatCurrency(totals.totalItem)}
                              </td>
                            </tr>
                            {hasDetails && (
                              <tr className="border-b border-[#E2D9C8]">
                                <td
                                  colSpan={4}
                                  className="pt-[0.5mm] pb-[3.2mm] pl-[5mm] pr-[2.2mm] text-[9pt] text-[#475569] leading-[1.4] break-words"
                                >
                                  {details.variationLines.length > 0 && (
                                    <ul className="space-y-[0.6mm]">
                                      {details.variationLines.map((line, vIdx) => (
                                        <li key={`qv-${vIdx}`}>• {line}</li>
                                      ))}
                                    </ul>
                                  )}
                                  {details.addonLines.length > 0 && (
                                    <div className={details.variationLines.length > 0 ? "mt-[1.2mm]" : ""}>
                                      <p className="font-semibold text-[#1B2537]">Adicionais:</p>
                                      <ul className="pl-[3mm] space-y-[0.4mm]">
                                        {details.addonLines.map((a, aIdx) => (
                                          <li key={`qa-${aIdx}`}>
                                            + {a.label} ({formatCurrency(a.value)})
                                          </li>
                                        ))}
                                      </ul>
                                    </div>
                                  )}
                                  {details.personalizationList.length > 0 && (
                                    <div
                                      className={
                                        details.variationLines.length > 0 || details.addonLines.length > 0
                                          ? "mt-[1.4mm]"
                                          : ""
                                      }
                                    >
                                      <p className="font-semibold text-[#0F2C59]">
                                        Personalizações ({details.personalizationList.length}):
                                      </p>
                                      <ol className="pl-[3mm] space-y-[0.4mm]">
                                        {details.personalizationList.map((entry, pIdx) => (
                                          <li key={`qp-${pIdx}`}>
                                            {pIdx + 1}. {entry}
                                          </li>
                                        ))}
                                      </ol>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )}
                          </tbody>
                        );
                      })
                    )}
                  </table>
                </div>

                {/* Order-level Client-Facing Personalizations (never internal admin notes) */}
                {hasOrderCustomizations && (
                  <div className="mt-[4mm] border border-[#D4AF37] bg-[#FCF9F3] px-[4mm] py-[2.5mm] text-[9pt] text-[#1B2537] leading-[1.4]">
                    <p className="font-bold text-[#0F2C59] mb-[1mm]">Personalização do Pedido</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-[4mm] gap-y-[0.8mm]">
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
                          <strong>Data do evento:</strong>{" "}
                          {formatOrderDateBR(order.customizationEventDate) || order.customizationEventDate}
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

                {/* Compact Financial Summary (persisted official values only; no partial/signal rows) */}
                <section className="mt-[6mm] ml-auto w-full sm:w-[78mm] space-y-[1.6mm] text-[10pt]">
                  <div className="flex justify-between gap-2 px-[2mm] text-[#526075]">
                    <span>Subtotal</span>
                    <span className="font-bold text-[#1B2537] whitespace-nowrap">
                      {formatCurrency(financials.subtotal)}
                    </span>
                  </div>
                  {financials.discount > 0 && (
                    <div className="flex justify-between gap-2 px-[2mm] text-[#9F1239]">
                      <span>Desconto</span>
                      <span className="font-bold whitespace-nowrap">
                        -{formatCurrency(financials.discount)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2 px-[2mm] text-[#526075]">
                    <span>{financials.isPickup ? "Taxa de retirada" : "Frete / Entrega"}</span>
                    <span className="font-bold text-[#1B2537] whitespace-nowrap">
                      {formatCurrency(financials.isPickup ? financials.pickupFee : financials.shipping)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-[2mm] bg-[#0F2C59] rounded-[1.2mm] px-[4mm] py-[2.8mm]">
                    <span className="font-bold uppercase text-[10.5pt] text-white tracking-wide">
                      VALOR TOTAL
                    </span>
                    <span className="font-bold text-[12pt] text-[#D4AF37] whitespace-nowrap">
                      {formatCurrency(financials.total)}
                    </span>
                  </div>
                </section>

                {/* Spacer pushes Terms & Conditions cleanly to the bottom of the A4 page */}
                <div className="flex-1 min-h-[10mm]" />

                {/* Footer — TERMOS E CONDIÇÕES (dynamic, zero invented terms) */}
                <footer className="a4-quote-footer pt-[4mm] border-t border-[#D4AF37] text-[9pt] leading-[1.45] text-[#526075]">
                  <h4 className="text-[11pt] font-bold uppercase text-[#0F2C59] tracking-wide mb-[2mm]">
                    TERMOS E CONDIÇÕES
                  </h4>
                  {quoteTermsText && (
                    <p className="whitespace-pre-line mb-[2mm]">{quoteTermsText}</p>
                  )}
                  {quoteValidityLabel && (
                    <p className="text-[#1B2537]">{quoteValidityLabel}</p>
                  )}
                  <p>Data de emissão: {emittedDateOnlyLabel}</p>
                  <p>Horário de emissão: {emittedTimeOnlyLabel}</p>
                  <p className="font-bold text-[#0F2C59]">Documento sem valor fiscal.</p>
                </footer>
              </main>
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
            height: auto !important;
            min-height: 0 !important;
            background: #ffffff !important;
            color: ${viewMode === "coupon" ? "#000000" : "#1B2537"} !important;
            width: ${viewMode === "coupon" ? `${THERMAL_PAPER_WIDTH_MM}mm` : "100%"} !important;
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
            max-width: ${viewMode === "coupon" ? `${THERMAL_PAPER_WIDTH_MM}mm` : "100%"} !important;
            padding: 0 !important;
            margin: 0 !important;
            background: #ffffff !important;
            overflow: visible !important;
          }
          .thermal-print-portal-root > div {
            position: static !important;
            width: ${viewMode === "coupon" ? `${THERMAL_PAPER_WIDTH_MM}mm` : "100%"} !important;
            max-width: ${viewMode === "coupon" ? `${THERMAL_PAPER_WIDTH_MM}mm` : "100%"} !important;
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
            max-width: ${viewMode === "coupon" ? `${THERMAL_PAPER_WIDTH_MM}mm` : "100%"} !important;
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
            height: auto !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding-left: ${THERMAL_SIDE_MARGIN_MM}mm !important;
            padding-right: ${THERMAL_SIDE_MARGIN_MM}mm !important;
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
            break-before: auto !important;
            page-break-before: auto !important;
            break-after: auto !important;
            page-break-after: auto !important;
            break-inside: auto !important;
            page-break-inside: auto !important;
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
          .thermal-store-logo {
            filter: grayscale(100%) contrast(175%) !important;
          }
          .thermal-pix-qr-box {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          .thermal-pix-qr-img {
            max-width: ${THERMAL_PIX_QR_SIZE_MM}mm !important;
            max-height: ${THERMAL_PIX_QR_SIZE_MM}mm !important;
            width: auto !important;
            height: auto !important;
            object-fit: contain !important;
            background-color: #FFFFFF !important;
            filter: none !important;
            opacity: 1 !important;
            image-rendering: pixelated !important;
            image-rendering: crisp-edges !important;
          }
          .thermal-section,
          .thermal-atomic-block,
          .thermal-line-atomic,
          .thermal-section-heading {
            break-before: auto !important;
            page-break-before: auto !important;
            break-after: auto !important;
            page-break-after: auto !important;
            break-inside: auto !important;
            page-break-inside: auto !important;
          }
          .thermal-copy-divider {
            break-before: auto !important;
            page-break-before: auto !important;
            margin-top: 2mm !important;
            padding-top: 2mm !important;
          }
          .a4-quote-sheet {
            width: 100% !important;
            max-width: 100% !important;
            min-height: 0 !important;
            height: auto !important;
            padding: 0 !important;
            margin: 0 !important;
            box-sizing: border-box !important;
            border: none !important;
            box-shadow: none !important;
            background: #ffffff !important;
            display: flex !important;
            flex-direction: row !important;
            align-items: stretch !important;
            overflow: visible !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          .a4-quote-sidebar {
            width: 44mm !important;
            flex-shrink: 0 !important;
            padding: 0 3mm 8mm 3mm !important;
            box-sizing: border-box !important;
          }
          .a4-quote-main {
            flex: 1 1 0% !important;
            min-width: 0 !important;
            padding: 8mm 8mm 8mm 4mm !important;
            box-sizing: border-box !important;
          }
          .a4-quote-table {
            width: 100% !important;
            table-layout: fixed !important;
          }
          .a4-quote-table thead {
            display: table-header-group !important;
          }
          .a4-quote-item-group {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          .a4-quote-table tr {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          .a4-quote-footer {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          @page {
            margin: ${viewMode === "coupon" ? `${THERMAL_OUTER_MARGIN_MM}mm` : "0mm"};
            size: ${
              viewMode === "coupon"
                ? `${THERMAL_PAPER_WIDTH_MM}mm ${Math.round(thermalHeightMm)}mm`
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
