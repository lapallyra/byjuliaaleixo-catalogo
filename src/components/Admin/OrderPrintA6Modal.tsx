import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";
import { Download, Loader2, Printer, Tag, X } from "lucide-react";
import { Order, SiteSettings } from "../../types";
import { getGlobalSettings, getSiteSettings } from "../../services/firebaseService";
import { OFFICIAL_COMPANY_ID, OFFICIAL_COMPANY_NAME } from "../../config/company";
import { buildOrderQrPayload, resolveOrderCode } from "../../utils/orderDocumentUtils";
import { exportOrderLabelPDF, OrderLabelUnit } from "../../utils/pdfGenerator";
import { appToast } from "../AppDialogProvider";
import { OrderProductionLabel } from "./OrderProductionLabel";

interface OrderPrintA6ModalProps {
  order: Order;
  onClose: () => void;
}

const ROLL_HEIGHT_PRESETS = [40, 60, 70, 80, 100];

/**
 * Independent Portal-mounted preview/print/PDF window for 58mm order/packaging labels.
 * Contains strictly NO financial values and never overlaps or traps the admin panel.
 */
export const OrderPrintA6Modal: React.FC<OrderPrintA6ModalProps> = ({ order, onClose }) => {
  const [settings, setSettings] = useState<Partial<SiteSettings>>({});
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [heightMm, setHeightMm] = useState<number>(70);
  const [isExporting, setIsExporting] = useState(false);

  const orderCode = useMemo(() => resolveOrderCode(order), [order]);
  const hasTrackingToken = Boolean(String(order.trackingToken || "").trim());

  const units = useMemo<OrderLabelUnit[]>(() => {
    const rawItems = Array.isArray(order.items) ? order.items : [];
    if (rawItems.length === 0) {
      return [{ productName: "Pedido", quantity: 1 }];
    }
    return rawItems.map((it: any, idx: number) => {
      const pList = Array.isArray(it?.personalizationList)
        ? it.personalizationList.map((e: any) => String(e || "").trim()).filter(Boolean)
        : [];
      const unitLabel =
        pList.length > 0
          ? `Pers.: ${pList.slice(0, 2).join(", ")}`
          : rawItems.length > 1
          ? `Item ${idx + 1}/${rawItems.length}`
          : undefined;
      return {
        productName: String(it?.product_name || it?.name || "Produto").trim(),
        quantity: Math.max(1, Number(it?.quantity) || 1),
        unitLabel,
      };
    });
  }, [order.items]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [site, global] = await Promise.all([
          getSiteSettings(OFFICIAL_COMPANY_ID).catch(() => null),
          getGlobalSettings().catch(() => null),
        ]);
        if (!active) return;
        if (site && global) setSettings({ ...global, ...site });
        else if (site) setSettings(site);
        else if (global) setSettings(global);
      } catch {
        // Keep safe defaults
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [order.id]);

  useEffect(() => {
    if (!hasTrackingToken) {
      setQrDataUrl(null);
      return;
    }
    let active = true;
    const payload = buildOrderQrPayload(order);
    QRCode.toDataURL(payload, {
      width: 180,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#000000", light: "#FFFFFF" },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [hasTrackingToken, order]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handlePrint = () => {
    try {
      window.print();
    } catch (err) {
      console.error("[OrderLabelModal] Erro ao imprimir etiqueta:", err);
      appToast("Não foi possível abrir a impressão. Use Baixar PDF.", "error");
    }
  };

  const handleDownloadPdf = async () => {
    setIsExporting(true);
    try {
      const { pageCount } = await exportOrderLabelPDF(order, settings, {
        heightMm,
        qrDataUrl,
        units,
      });
      appToast(
        `Etiqueta 58mm (#${orderCode}) baixada (${pageCount} ${pageCount === 1 ? "etiqueta" : "etiquetas"}).`,
        "success"
      );
    } catch (err) {
      console.error("[OrderLabelModal] Erro ao baixar PDF da etiqueta:", err);
      appToast("Erro ao gerar PDF da etiqueta.", "error");
    } finally {
      setIsExporting(false);
    }
  };

  const modalContent = (
    <div
      className="label-print-portal-root fixed inset-0 z-[1200] bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-[#FAF8F5] w-full max-w-2xl max-h-[92vh] rounded-[16px] shadow-2xl border border-[#DFD2BA] flex flex-col overflow-hidden">
        {/* Toolbar */}
        <div className="print:hidden px-3 sm:px-4 py-3 bg-white border-b border-[#E5DAC5] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Tag size={17} className="text-[#0F2C59] shrink-0" />
            <h2 className="text-[clamp(0.9rem,1.6vw,1.05rem)] font-bold text-[#0F2C59] whitespace-nowrap truncate">
              Etiqueta 58 mm — Pedido #{orderCode}
            </h2>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#475569] mr-1">
              <span>Bobina:</span>
              <select
                value={heightMm}
                onChange={(e) => setHeightMm(Number(e.target.value) || 70)}
                className="h-9 px-2 bg-[#FAF8F5] border border-[#E2D6C0] rounded-xl text-xs font-bold text-[#1B2537] outline-none"
              >
                {ROLL_HEIGHT_PRESETS.map((preset) => (
                  <option key={preset} value={preset}>
                    58 × {preset} mm
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              onClick={handlePrint}
              disabled={isExporting}
              className="inline-flex items-center gap-1.5 h-9 px-3 bg-[#0F2C59] hover:bg-[#163B74] text-white rounded-xl text-xs font-bold whitespace-nowrap disabled:opacity-60 transition-colors cursor-pointer"
            >
              <Printer size={14} />
              <span>Imprimir</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={isExporting}
              className="inline-flex items-center gap-1.5 h-9 px-3 bg-white hover:bg-[#F3ECDF] border border-[#DFD2BA] text-[#0F2C59] rounded-xl text-xs font-bold whitespace-nowrap disabled:opacity-60 transition-colors cursor-pointer"
            >
              {isExporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              <span>Baixar PDF</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="h-9 w-9 inline-flex items-center justify-center rounded-xl hover:bg-slate-100 text-[#1B2537] transition-colors cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Preview Area */}
        <div
          id="printable-label"
          className="flex-1 overflow-y-auto p-4 sm:p-6 flex flex-col items-center gap-4 print:p-0 print:overflow-visible print:bg-white"
        >
          {units.map((unit, idx) => (
            <div key={`lbl-${idx}`} className={idx > 0 ? "label-page-break" : ""}>
              <OrderProductionLabel
                order={order}
                productName={unit.productName}
                quantity={unit.quantity}
                unitLabel={unit.unitLabel}
                logoUrl={String(settings.store_logo || "").trim()}
                storeName={String(settings.store_name || OFFICIAL_COMPANY_NAME).trim()}
                qrDataUrl={qrDataUrl}
                heightMm={heightMm}
              />
            </div>
          ))}

          <p className="print:hidden text-[11px] text-[#1B2537]/65 text-center max-w-sm leading-relaxed">
            Etiqueta de identificação <strong>58 × {heightMm} mm</strong> (sem valores financeiros).
            {units.length > 1 ? ` ${units.length} etiquetas geradas (uma por item).` : ""}
          </p>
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
            width: 58mm !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          body > *:not(.label-print-portal-root) {
            display: none !important;
          }
          .label-print-portal-root {
            position: static !important;
            inset: auto !important;
            display: block !important;
            padding: 0 !important;
            margin: 0 !important;
            background: #ffffff !important;
            width: 58mm !important;
          }
          .label-print-portal-root > div {
            position: static !important;
            max-width: none !important;
            max-height: none !important;
            border: none !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            background: #ffffff !important;
            overflow: visible !important;
          }
          #printable-label {
            display: block !important;
            padding: 0 !important;
            margin: 0 !important;
            gap: 0 !important;
          }
          .label-58-sheet {
            border: none !important;
            margin: 0 !important;
            box-shadow: none !important;
          }
          .label-page-break {
            page-break-before: always !important;
            break-before: page !important;
          }
          @page {
            size: 58mm ${heightMm}mm;
            margin: 0mm;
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
