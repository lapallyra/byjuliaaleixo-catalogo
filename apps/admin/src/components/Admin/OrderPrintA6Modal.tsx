import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Loader2, Printer, Share2, Tag, X } from "lucide-react";
import { CompanyId, Customer, Order, SiteSettings } from "@lapallyra/contracts";
import {
  getAdminGlobalSettings,
  getAdminSiteSettings,
  getCustomerById,
} from "../../services/firebaseService";
import { OFFICIAL_COMPANY_ID, OFFICIAL_COMPANY_NAME } from "@lapallyra/brand-tokens";
import {
  A6_HEIGHT_MM,
  A6_WIDTH_MM,
  buildLabelShareText,
  hasOrderIdentificationSnapshot,
  resolveOrderCode,
} from "@lapallyra/domain-rules";
import {
  buildActiveOrdersVerificationPDF,
  buildOrderLabelPDF,
  exportActiveOrdersVerificationPDF,
  exportOrderLabelPDF,
} from "../../utils/pdfGenerator";
import { appToast } from "../AppDialogProvider";
import { OrderProductionLabel, splitOrderIntoA6Pages } from "./OrderProductionLabel";

export interface OrderPrintA6ModalProps {
  order?: Order;
  orders?: Order[];
  mode?: "single" | "batch";
  companyId?: string;
  onClose: () => void;
}

/**
 * Centralized Portal-mounted preview/print/PDF/share modal for:
 * - Single-order "Etiqueta A6" (105 × 148 mm)
 * - Batch "Conferência de Ativos" (one A6 sheet per active/selected order)
 */
export const OrderPrintA6Modal: React.FC<OrderPrintA6ModalProps> = ({
  order,
  orders,
  mode,
  companyId = OFFICIAL_COMPANY_ID,
  onClose,
}) => {
  const [settings, setSettings] = useState<Partial<SiteSettings>>({});
  const [customersById, setCustomersById] = useState<Record<string, Customer>>({});
  const [isExporting, setIsExporting] = useState(false);
  const [isSharing, setIsSharing] = useState(false);

  const isBatch = mode === "batch" || (!order && Array.isArray(orders));
  const targetOrders = useMemo<Order[]>(() => {
    if (isBatch) return Array.isArray(orders) ? orders : [];
    return order ? [order] : [];
  }, [isBatch, orders, order]);

  const singleCode = useMemo(
    () => (targetOrders[0] ? resolveOrderCode(targetOrders[0]) : "S/N"),
    [targetOrders]
  );

  // For legacy orders lacking a saved identification snapshot, fetch ONLY by exact customerId.
  const legacyCustomerIdsKey = useMemo(() => {
    const ids = new Set<string>();
    targetOrders.forEach((ord) => {
      if (!hasOrderIdentificationSnapshot(ord)) {
        const cid = String(ord?.customerId || "").trim();
        if (cid) ids.add(cid);
      }
    });
    return Array.from(ids).sort().join("|");
  }, [targetOrders]);

  useEffect(() => {
    if (!legacyCustomerIdsKey) {
      setCustomersById({});
      return;
    }
    let active = true;
    const ids = legacyCustomerIdsKey.split("|").filter(Boolean);
    const loadCustomers = async () => {
      const entries = await Promise.all(
        ids.map(async (id) => {
          const customer = await getCustomerById(id).catch(() => null);
          return [id, customer] as const;
        })
      );
      if (!active) return;
      const nextMap: Record<string, Customer> = {};
      entries.forEach(([id, customer]) => {
        if (customer && customer.id === id) {
          nextMap[id] = customer;
        }
      });
      setCustomersById(nextMap);
    };
    void loadCustomers();
    return () => {
      active = false;
    };
  }, [legacyCustomerIdsKey]);

  // Pre-paginate every order into identical A6 sheets matching the exported PDF page-for-page
  const renderedPages = useMemo(() => {
    const pages: Array<{
      key: string;
      order: Order;
      linkedCustomer: Customer | null;
      rows: ReturnType<typeof splitOrderIntoA6Pages>[number];
      pageIndex: number;
      totalPages: number;
      isContinuation: boolean;
    }> = [];

    targetOrders.forEach((ord, orderIdx) => {
      const cid = String(ord?.customerId || "").trim();
      const linkedCustomer = cid ? customersById[cid] || null : null;
      const orderPages = splitOrderIntoA6Pages(ord, linkedCustomer);
      const safeOrderKey = ord.id || ord.code || String(orderIdx);
      orderPages.forEach((rows, pageIdx) => {
        pages.push({
          key: `${safeOrderKey}-p${pageIdx}`,
          order: ord,
          linkedCustomer,
          rows,
          pageIndex: pageIdx,
          totalPages: orderPages.length,
          isContinuation: pageIdx > 0,
        });
      });
    });

    return pages;
  }, [targetOrders, customersById]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [site, global] = await Promise.all([
          getAdminSiteSettings((companyId || OFFICIAL_COMPANY_ID) as CompanyId).catch(() => null),
          getAdminGlobalSettings().catch(() => null),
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
  }, [companyId, singleCode]);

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
      console.error("[OrderPrintA6Modal] Erro ao imprimir:", err);
      appToast("Não foi possível abrir a impressão. Use Baixar PDF.", "error");
    }
  };

  const handleDownloadPdf = async () => {
    setIsExporting(true);
    try {
      if (isBatch) {
        const { pageCount } = await exportActiveOrdersVerificationPDF(
          targetOrders,
          companyId,
          settings,
          { customersById }
        );
        appToast(
          `Conferência de Ativos A6 baixada (${pageCount} ${pageCount === 1 ? "página" : "páginas"}).`,
          "success"
        );
      } else if (targetOrders[0]) {
        const cid = String(targetOrders[0]?.customerId || "").trim();
        const linkedCustomer = cid ? customersById[cid] || null : null;
        const { pageCount } = await exportOrderLabelPDF(targetOrders[0], settings, {
          linkedCustomer,
        });
        appToast(
          `Etiqueta A6 (#${singleCode}) baixada (${pageCount} ${pageCount === 1 ? "página" : "páginas"}).`,
          "success"
        );
      }
    } catch (err) {
      console.error("[OrderPrintA6Modal] Erro ao baixar PDF A6:", err);
      appToast("Erro ao gerar PDF A6.", "error");
    } finally {
      setIsExporting(false);
    }
  };

  const handleShare = async () => {
    setIsSharing(true);
    try {
      const firstCid = String(targetOrders[0]?.customerId || "").trim();
      const firstLinkedCustomer = firstCid ? customersById[firstCid] || null : null;
      const built = isBatch
        ? await buildActiveOrdersVerificationPDF(targetOrders, companyId, settings, {
            customersById,
          })
        : targetOrders[0]
          ? await buildOrderLabelPDF(targetOrders[0], settings, {
              linkedCustomer: firstLinkedCustomer,
            })
          : null;

      if (!built) return;

      const shareTitle = isBatch
        ? `Conferência de Ativos A6 (${targetOrders.length} ${targetOrders.length === 1 ? "pedido" : "pedidos"})`
        : `Etiqueta A6 — Pedido #${singleCode}`;

      const shareText = isBatch
        ? `${settings.store_name || OFFICIAL_COMPANY_NAME} — Conferência de Ativos A6 (${targetOrders.length} ${targetOrders.length === 1 ? "pedido" : "pedidos"}).`
        : buildLabelShareText(targetOrders[0], settings);

      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        const pdfFile =
          typeof File !== "undefined"
            ? new File([built.blob], built.filename, { type: "application/pdf" })
            : null;
        if (
          pdfFile &&
          typeof navigator.canShare === "function" &&
          navigator.canShare({ files: [pdfFile] })
        ) {
          await navigator.share({
            title: shareTitle,
            text: shareText,
            files: [pdfFile],
          });
          return;
        }
        await navigator.share({ title: shareTitle, text: shareText });
        return;
      }

      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareText).catch(() => undefined);
      }
      built.doc.save(built.filename);
      appToast(
        "Resumo copiado e PDF A6 baixado para compartilhar.",
        "success"
      );
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        console.error("[OrderPrintA6Modal] Erro ao compartilhar:", err);
        appToast("Não foi possível compartilhar. Use Baixar PDF.", "error");
      }
    } finally {
      setIsSharing(false);
    }
  };

  const titleText = isBatch
    ? `Conferência de Ativos A6 (${targetOrders.length} ${targetOrders.length === 1 ? "pedido" : "pedidos"})`
    : `Etiqueta A6 — Pedido #${singleCode}`;

  const busy = isExporting || isSharing;

  const modalContent = (
    <div
      className="label-print-portal-root fixed inset-0 z-[1200] bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-[#FAF8F5] w-full max-w-3xl max-h-[92vh] rounded-[16px] shadow-2xl border border-[#DFD2BA] flex flex-col overflow-hidden">
        {/* Toolbar: strictly [Imprimir] [Baixar PDF] [Compartilhar] [Fechar] */}
        <div className="print:hidden px-3 sm:px-4 py-3 bg-white border-b border-[#E5DAC5] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Tag size={17} className="text-[#0F2C59] shrink-0" />
            <h2 className="text-[clamp(0.9rem,1.6vw,1.05rem)] font-bold text-[#0F2C59] whitespace-nowrap truncate">
              {titleText}
            </h2>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            <button
              type="button"
              onClick={handlePrint}
              disabled={busy || renderedPages.length === 0}
              className="inline-flex items-center gap-1.5 h-9 px-3 bg-white hover:bg-[#F3ECDF] border border-[#DFD2BA] text-[#0F2C59] rounded-xl text-xs font-bold whitespace-nowrap disabled:opacity-60 transition-colors cursor-pointer"
            >
              <Printer size={14} />
              <span>Imprimir</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={busy}
              className="inline-flex items-center gap-1.5 h-9 px-3 bg-[#0F2C59] hover:bg-[#163B74] text-white rounded-xl text-xs font-bold whitespace-nowrap disabled:opacity-60 transition-colors cursor-pointer"
            >
              {isExporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              <span>Baixar PDF</span>
            </button>

            <button
              type="button"
              onClick={handleShare}
              disabled={busy || targetOrders.length === 0}
              className="inline-flex items-center gap-1.5 h-9 px-3 bg-[#D4AF37] hover:bg-[#C39E2B] text-[#0F2C59] rounded-xl text-xs font-bold whitespace-nowrap disabled:opacity-60 transition-colors cursor-pointer"
            >
              {isSharing ? <Loader2 size={14} className="animate-spin" /> : <Share2 size={14} />}
              <span>Compartilhar</span>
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
          className="flex-1 overflow-y-auto p-4 sm:p-6 flex flex-col items-center gap-4 print:p-0 print:gap-0 print:overflow-visible print:bg-white"
        >
          {renderedPages.length === 0 ? (
            <div className="bg-white border border-[#D8CEBC] p-8 text-center text-sm text-[#475569] max-w-md">
              Nenhum pedido ativo para conferência no momento.
            </div>
          ) : (
            renderedPages.map((pg, idx) => (
              <div
                key={pg.key}
                className={idx > 0 ? "label-a6-page-break" : "label-a6-page"}
              >
                <OrderProductionLabel
                  order={pg.order}
                  settings={settings}
                  linkedCustomer={pg.linkedCustomer}
                  rows={pg.rows}
                  pageIndex={pg.pageIndex}
                  totalPages={pg.totalPages}
                  isContinuation={pg.isContinuation}
                />
              </div>
            ))
          )}

          {renderedPages.length > 0 && (
            <p className="print:hidden text-[11px] text-[#1B2537]/65 text-center max-w-md leading-relaxed">
              Formato oficial <strong>A6 ({A6_WIDTH_MM} × {A6_HEIGHT_MM} mm)</strong>, margens de 5 mm, sem QR Code.
              {renderedPages.length > 1
                ? ` Total de ${renderedPages.length} páginas.`
                : ""}
            </p>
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
            width: ${A6_WIDTH_MM}mm !important;
            height: auto !important;
            min-height: 0 !important;
            background: #FFFFFF !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            zoom: 1 !important;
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
            width: ${A6_WIDTH_MM}mm !important;
            max-width: ${A6_WIDTH_MM}mm !important;
            background: #FFFFFF !important;
            overflow: visible !important;
          }
          .label-print-portal-root > div {
            position: static !important;
            width: ${A6_WIDTH_MM}mm !important;
            max-width: ${A6_WIDTH_MM}mm !important;
            height: auto !important;
            max-height: none !important;
            margin: 0 !important;
            padding: 0 !important;
            border: none !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            background: #FFFFFF !important;
            overflow: visible !important;
          }
          .print\\:hidden {
            display: none !important;
          }
          #printable-label {
            display: block !important;
            padding: 0 !important;
            margin: 0 !important;
            gap: 0 !important;
            width: ${A6_WIDTH_MM}mm !important;
            background: #FFFFFF !important;
            overflow: visible !important;
          }
          .label-a6-sheet {
            width: ${A6_WIDTH_MM}mm !important;
            height: ${A6_HEIGHT_MM}mm !important;
            margin: 0 !important;
            border: none !important;
            box-shadow: none !important;
            background: #FFFFFF !important;
            box-sizing: border-box !important;
            break-inside: avoid !important;
            page-break-inside: avoid !important;
            overflow: hidden !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          .label-a6-page-break {
            page-break-before: always !important;
            break-before: page !important;
          }
          .label-a6-table thead {
            display: table-header-group !important;
          }
          .label-a6-table tr {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          @page {
            size: ${A6_WIDTH_MM}mm ${A6_HEIGHT_MM}mm;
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
