import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X, Printer } from "lucide-react";
import { Order, CompanyId, SiteSettings } from "../../types";
import { getGlobalSettings, getSiteSettings } from "../../services/firebaseService";
import { safeFormat, safeFormatISO } from "../../lib/dateUtils";
import { ImageWithFallback } from "../ImageWithFallback";
import { exportOrderReceiptPDF } from "../../utils/pdfGenerator";
import { getThermalPrintConfig } from "../../utils/thermalPrint";
import { OFFICIAL_COMPANY_ID, OFFICIAL_COMPANY_NAME } from "../../config/company";
import {
  computeOrderItemTotals,
  computeOrderSubtotalFromItems,
  getAddonChargeModeLabel,
} from "../../utils/addons";

interface OrderReceiptModalProps {
  order: Order;
  onClose: () => void;
  autoPrint?: boolean;
}

export const OrderReceiptModal: React.FC<OrderReceiptModalProps> = ({
  order,
  onClose,
  autoPrint = false,
}) => {
  const [settings, setSettings] = useState<Partial<SiteSettings>>({});
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [receiptType, setReceiptType] = useState<"receipt" | "coupon">(
    "coupon", // Default to coupon for 58mm thermal printers
  );
  const [copies, setCopies] = useState<1 | 2>(() => getThermalPrintConfig().copies);
  const hasAutoPrintedRef = useRef(false);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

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
  }, [order.companyId, order.id, order.code]);

  useEffect(() => {
    if (!autoPrint || receiptType !== "coupon" || !settingsLoaded || hasAutoPrintedRef.current) {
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
      window.print();
    }, 250);

    return () => {
      clearTimeout(timer);
      window.removeEventListener("afterprint", handleAfterPrint);
    };
  }, [autoPrint, receiptType, settingsLoaded]);

  const handlePrint = () => {
    exportOrderReceiptPDF(order, settings);
  };

  const studioName = settings.store_name || OFFICIAL_COMPANY_NAME;

  const safeItems = Array.isArray(order?.items) ? order.items : [];
  const subtotal = computeOrderSubtotalFromItems(safeItems);

  const isPickupOrder = order.deliveryType === "retirada";
  const shipping = isPickupOrder ? 0 : (Number(order.shippingCost) || 0);
  const pickupFee = isPickupOrder ? (Number((order as any).pickupFee) || 0) : 0;
  const discount = Number(order.discount) || 0;
  const totalPaid =
    typeof order.paidAmount === "number"
      ? order.paidAmount
      : typeof order.signalValue === "number"
        ? order.signalValue
        : Array.isArray(order.payments)
          ? order.payments.reduce((sum, p) => sum + (Number(p?.amount) || 0), 0)
          : order.hasSignal
            ? (Number(order.total) || 0) * 0.5
            : 0;
  const remaining = Math.max(0, (Number(order.total) || 0) - totalPaid);

  const formatCurrency = (val: number) => {
    return "R$ " + (Number(val) || 0).toFixed(2).replace(".", ",");
  };

  const formatPhone = (phone: string) => {
    const cleaned = String(phone || "").replace(/\D/g, "");
    if (cleaned.length === 11) {
      return `(${cleaned.slice(0, 2)}) 9 ${cleaned.slice(2, 6)}-${cleaned.slice(6)}`;
    }
    if (cleaned.length === 10) {
      return `(${cleaned.slice(0, 2)}) ${cleaned.slice(2, 6)}-${cleaned.slice(6)}`;
    }
    return phone;
  };

  const formatOrigin = (source?: string) => {
    if (!source) return "Sistema";
    const s = source.toLowerCase();
    if (s === "catalog" || s === "catalogo" || s === "site" || s === "checkout") return "Site";
    if (s === "admin") return "Painel Admin";
    return source;
  };

  const hasOrderCustomization = Boolean(
    order.customizationName ||
      order.customizationTheme ||
      order.customizationColors ||
      order.customizationArtText ||
      order.customizationEventDate ||
      order.customizationNotes,
  );

  const renderCouponCopy = (copyIndex: number) => (
    <div
      key={`coupon-copy-${copyIndex}`}
      className={`text-[11px] leading-[1.35] text-black bg-white p-[2mm] select-none font-mono ${
        copyIndex > 0 ? "print:break-before-page mt-6 pt-4 border-t-2 border-dashed border-black print:mt-0 print:border-t-0" : ""
      }`}
    >
      {/* Header Branding */}
      <div className="text-center mb-2">
        <h2 className="text-[13px] font-black uppercase tracking-tight leading-tight">
          {studioName}
        </h2>
        <p className="text-[9px] font-bold uppercase mt-0.5">
          *** CUPOM NÃO FISCAL ***
        </p>
        {settings.store_contact && (
          <p className="text-[10px] mt-0.5">{settings.store_contact}</p>
        )}
        {copies > 1 && (
          <p className="text-[9px] font-bold uppercase mt-0.5">
            VIA {copyIndex + 1}/{copies}
          </p>
        )}
      </div>

      {/* Order Metadata */}
      <div className="border-t border-dashed border-black pt-1.5 pb-1.5 space-y-0.5">
        <p className="text-[12px]">
          <strong>PEDIDO:</strong> #{order.code || order.id}
        </p>
        <p>
          <strong>ORIGEM:</strong> {formatOrigin(order.source)}
        </p>
        <p>
          <strong>EMISSÃO:</strong> {safeFormat(new Date(), "dd/MM/yyyy HH:mm")}
        </p>
        <p className="uppercase">
          <strong>LOGÍSTICA:</strong>{" "}
          {order.deliveryType === "retirada"
            ? "Retirada"
            : order.deliveryType === "delivery"
              ? "Entrega"
              : "Envio"}
        </p>
        {order.deliveryType === "retirada" && (order.retiradaDate || order.retiradaTime) ? (
          <p>
            <strong>RETIRADA:</strong>{" "}
            {order.retiradaDate ? safeFormatISO(order.retiradaDate, "dd/MM/yyyy") : ""}{" "}
            {order.retiradaTime ? `às ${order.retiradaTime}` : ""}
          </p>
        ) : (
          <p>
            <strong>ENTREGA:</strong>{" "}
            {order.deliveryDate ? safeFormatISO(order.deliveryDate, "dd/MM/yyyy") : "A combinar"}
          </p>
        )}
        {(order.isEmergency || order.priority === "urgente" || order.priority === "alta") && (
          <p className="font-black uppercase">*** PRIORIDADE / URGENTE ***</p>
        )}
      </div>

      {/* Customer Details */}
      <div className="border-t border-dashed border-black py-1.5 space-y-0.5">
        <p className="uppercase break-words">
          <strong>CLIENTE:</strong> {order.customerName || "Não informado"}
        </p>
        <p>
          <strong>CONTATO:</strong>{" "}
          {order.contact ? formatPhone(order.contact) : "Não informado"}
        </p>
        {order.deliveryType !== "retirada" && (order.address || order.customerAddress) && (
          <p className="break-words text-[10px]">
            <strong>ENDEREÇO:</strong> {order.address || order.customerAddress}
          </p>
        )}
      </div>

      {/* Items List */}
      <div className="border-t border-dashed border-black py-1.5">
        <p className="font-bold text-center mb-1.5">--- ITENS DO PEDIDO ---</p>
        <div className="space-y-2">
          {safeItems.map((item, idx) => {
            const totals = computeOrderItemTotals(item);
            const unitPrice = totals.baseUnitPrice;
            const qty = totals.itemQty;
            return (
              <div key={`coupon-item-${copyIndex}-${idx}`} className="space-y-0.5">
                <div className="font-bold uppercase text-[10px] break-words">
                  {item.product_name}
                </div>
                <div className="flex justify-between text-[10px]">
                  <span>
                    {qty}x {formatCurrency(unitPrice)}
                  </span>
                  <span className="font-bold">{formatCurrency(unitPrice * qty)}</span>
                </div>
                {totals.selectedAddons.length > 0 && (
                  <div className="pl-1.5 border-l border-black/40 text-[9px] space-y-0.5 break-words">
                    {totals.selectedAddons.map((addon) => (
                      <div key={addon.addonId} className="flex justify-between gap-1">
                        <span>
                          + {addon.quantity > 1 ? `${addon.quantity}x ` : ""}{addon.name}
                        </span>
                        <span className="shrink-0">{formatCurrency(addon.totalPrice)}</span>
                      </div>
                    ))}
                  </div>
                )}
                {((item as any).appliedWholesaleTierLabel ||
                  (item as any).selectedVariation ||
                  (item as any).customName ||
                  (item as any).customPhrase ||
                  (item as any).customNotes ||
                  (Array.isArray((item as any).personalizationList) && (item as any).personalizationList.length > 0)) && (
                  <div className="pl-1.5 border-l border-black/40 text-[9px] space-y-0.5 break-words">
                    {(item as any).appliedWholesaleTierLabel && (
                      <p>• Faixa: {(item as any).appliedWholesaleTierLabel}</p>
                    )}
                    {(item as any).selectedVariation && (
                      <p>• Opção: {(item as any).selectedVariation}</p>
                    )}
                    {(item as any).customName && (
                      <p>• Nome: {(item as any).customName}</p>
                    )}
                    {(item as any).customPhrase && (
                      <p>• Frase: {(item as any).customPhrase}</p>
                    )}
                    {Array.isArray((item as any).personalizationList) && (item as any).personalizationList.length > 0 && (
                      <div className="pt-0.5 space-y-0.5">
                        <p className="font-bold">Personalizações ({(item as any).personalizationList.length}/{qty}):</p>
                        {(item as any).personalizationList.map((entry: string, pIdx: number) => (
                          <p key={pIdx}>{pIdx + 1}. {entry}</p>
                        ))}
                      </div>
                    )}
                    {(item as any).customNotes && (
                      <p>• Obs: {(item as any).customNotes}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Order-level Customization */}
      {hasOrderCustomization && (
        <div className="border-t border-dashed border-black py-1.5 space-y-0.5 text-[10px] break-words">
          <p className="font-bold text-center">--- PERSONALIZAÇÃO ---</p>
          {order.customizationName && <p><strong>Nome:</strong> {order.customizationName}</p>}
          {order.customizationTheme && <p><strong>Tema:</strong> {order.customizationTheme}</p>}
          {order.customizationColors && <p><strong>Cores:</strong> {order.customizationColors}</p>}
          {order.customizationEventDate && (
            <p><strong>Evento:</strong> {safeFormatISO(order.customizationEventDate, "dd/MM/yyyy")}</p>
          )}
          {order.customizationArtText && <p><strong>Arte:</strong> {order.customizationArtText}</p>}
          {order.customizationNotes && <p><strong>Notas:</strong> {order.customizationNotes}</p>}
        </div>
      )}

      {/* Totals Summary */}
      <div className="border-t border-dashed border-black py-1.5 space-y-0.5">
        <div className="flex justify-between">
          <span>Subtotal:</span>
          <span>{formatCurrency(subtotal)}</span>
        </div>
        {discount > 0 && (
          <div className="flex justify-between">
            <span>Desconto:</span>
            <span>-{formatCurrency(discount)}</span>
          </div>
        )}
        {isPickupOrder ? (
          <div className="flex justify-between">
            <span>Taxa Retirada:</span>
            <span>{pickupFee > 0 ? formatCurrency(pickupFee) : "Grátis"}</span>
          </div>
        ) : (
          <div className="flex justify-between">
            <span>Frete/Envio:</span>
            <span>{formatCurrency(shipping)}</span>
          </div>
        )}
        <div className="flex justify-between font-black text-[12px] border-t border-dotted border-black pt-1 mt-1">
          <span>TOTAL:</span>
          <span>{formatCurrency(order.total)}</span>
        </div>
        {totalPaid > 0 && (
          <div className="flex justify-between text-[10px]">
            <span>{remaining > 0 && (order.hasSignal || order.paymentStatus === "partial") ? "Pago (legado):" : "Pago:"}</span>
            <span>{formatCurrency(totalPaid)}</span>
          </div>
        )}
        {remaining > 0 && totalPaid > 0 && (
          <div className="flex justify-between font-bold text-[10px]">
            <span>Restante:</span>
            <span>{formatCurrency(remaining)}</span>
          </div>
        )}
        {order.paymentMethod && (
          <p className="text-[10px] uppercase pt-0.5">
            <strong>PGTO:</strong> {order.paymentMethod}
          </p>
        )}
      </div>

      {order.observations && (
        <div className="border-t border-dashed border-black py-1.5 text-[10px] break-words">
          <p className="font-bold uppercase">Observações:</p>
          <p className="whitespace-pre-wrap">{order.observations}</p>
        </div>
      )}

      {/* Footer text */}
      <div className="border-t border-dashed border-black pt-2 pb-4 text-center space-y-1">
        <p className="font-bold text-[10px]">Obrigado pela preferência!</p>
        {settings.receipt_footer && (
          <p className="text-[9px] mt-0.5 leading-tight break-words">
            {settings.receipt_footer}
          </p>
        )}
        <p className="text-[8px] mt-1 font-sans uppercase">
          SISTEMA DE GESTÃO ATELIÊ
        </p>
      </div>
    </div>
  );

  const modalContent = (
    <div className="thermal-print-portal-root fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm print:static print:inset-auto print:p-0 print:bg-white overflow-y-auto">
      {/* Printable Area */}
      <div className="bg-white w-full max-w-screen-lg max-h-[90vh] md:max-h-[95vh] rounded-[2rem] shadow-2xl overflow-y-auto scrollbar-hide flex flex-col relative print:shadow-none print:max-h-none print:w-full print:max-w-none print:rounded-none print:overflow-visible my-auto">
        {/* Header - Not Printed */}
        <div className="p-4 sm:p-6 border-b border-[#F0E6D2] flex flex-wrap justify-between items-center gap-3 print:hidden bg-white sticky top-0 z-10">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setReceiptType("receipt")}
              className={`px-3 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${receiptType === "receipt" ? "bg-black text-white" : "bg-slate-100 text-[#A09898] hover:text-slate-900"}`}
            >
              COMPROVANTE
            </button>
            <button
              type="button"
              onClick={() => setReceiptType("coupon")}
              className={`px-3 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${receiptType === "coupon" ? "bg-black text-white" : "bg-slate-100 text-[#A09898] hover:text-slate-900"}`}
            >
              CUPOM 58MM
            </button>
            {receiptType === "coupon" && (
              <div className="flex items-center gap-1 ml-1 bg-slate-100 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setCopies(1)}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all ${copies === 1 ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"}`}
                >
                  1 via
                </button>
                <button
                  type="button"
                  onClick={() => setCopies(2)}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all ${copies === 2 ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"}`}
                >
                  2 vias
                </button>
              </div>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={receiptType === "receipt" ? handlePrint : () => window.print()}
              className="flex items-center gap-2 px-4 py-2.5 bg-black text-white rounded-xl hover:bg-gray-800 transition-all text-xs font-bold uppercase tracking-widest"
              title={receiptType === "receipt" ? "Abrir PDF" : "Imprimir Cupom 58mm"}
            >
              <Printer size={18} />
              {receiptType === "receipt" ? "Abrir PDF" : "Imprimir 58mm"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2.5 bg-slate-50 text-[#A09898] rounded-xl hover:bg-rose-500 transition-all hover:text-white"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Dynamic content rendering based on receiptType */}
        <div
          id="printable-receipt"
          className={
            receiptType === "coupon"
              ? "p-2 font-mono text-black bg-white w-[58mm] max-w-[58mm] mx-auto border border-gray-200 shadow-xs my-6 rounded-xl print:border-none print:shadow-none print:p-0 print:my-0 print:mx-0 print:rounded-none"
              : "p-8 md:p-12 font-sans text-slate-900 bg-white w-full max-w-[210mm] mx-auto print:p-0 print:m-0 print:max-w-none"
          }
        >
          {receiptType === "coupon" ? (
            Array.from({ length: copies }).map((_, copyIndex) => renderCouponCopy(copyIndex))
          ) : (
            /* ==============================================================
               COMPROVANTE - Elegant Spacious A4 Layout 
               ============================================================== */
            <>
              {/* Header */}
              <div className="flex justify-between items-start mb-12">
                <div>
                  <h1
                    className="text-3xl font-bold uppercase tracking-tight"
                    style={{ color: settings.theme_primary_color }}
                  >
                    {studioName}
                  </h1>
                  <p className="whitespace-pre-line text-sm text-gray-600 mt-2">
                    {settings.store_address || ""}
                  </p>
                  <p className="text-sm text-gray-600">
                    {settings.store_contact || order.contact}
                  </p>
                </div>
                <div className="text-right">
                  {settings.store_logo && (
                    <ImageWithFallback
                      src={settings.store_logo}
                      alt="Logo"
                      className="w-24 h-24 object-contain"
                      referrerPolicy="no-referrer"
                    />
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-6 py-8 border-y border-slate-100 mb-10">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">Código do Pedido</label>
                  <div className="text-xl font-black text-slate-900 tracking-tighter italic">#{order.code}</div>
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">Data de Emissão</label>
                  <div className="text-xl font-black text-slate-900 tracking-tighter">{safeFormat(new Date(), "dd/MM/yyyy")}</div>
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">
                    {isPickupOrder ? "Retirada Agendada" : "Previsão de Entrega"}
                  </label>
                  <div className="text-xl font-black text-[#D88D85] tracking-tighter">
                    {isPickupOrder && (order.retiradaDate || order.retiradaTime)
                      ? `${order.retiradaDate ? safeFormatISO(order.retiradaDate, "dd/MM/yyyy") : ""}${order.retiradaTime ? ` às ${order.retiradaTime}` : ""}`
                      : order.deliveryDate
                        ? safeFormatISO(order.deliveryDate, "dd/MM/yyyy")
                        : "A Combinar"}
                  </div>
                </div>
              </div>

              {/* Customer */}
              <div className="mb-12 flex flex-col gap-6 bg-slate-50/50 p-8 rounded-3xl border border-slate-100">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">Cliente / Comprador</label>
                  <div className="text-xl font-black text-slate-900 uppercase tracking-tight">{order.customerName}</div>
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">Canal de Contato</label>
                  <div className="text-xl font-black text-slate-600 truncate">{order.contact}</div>
                </div>
              </div>

              {/* Items */}
              <div className="flex flex-col gap-4 mb-12">
                <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest border-b border-gray-300 pb-2">Itens do Pedido</h3>
                {safeItems.map((item, idx) => {
                  const totals = computeOrderItemTotals(item);
                  return (
                    <div
                      key={`receipt-item-${order.id || "ord"}-${item.id || item.product_name}-${idx}`}
                      className="flex flex-col gap-2 p-4 bg-white border border-slate-100 rounded-xl"
                    >
                      <div className="space-y-1">
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">Produto</label>
                        <div className="text-[14px] font-bold text-slate-800 uppercase leading-snug">{item.product_name}</div>
                      </div>

                      <div className="text-xs text-gray-600 mt-1 mb-2 bg-slate-50 p-3 rounded-lg border border-slate-100">
                        <span className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5">Detalhes / Personalização</span>
                        {(item as any).selectedVariation && <p className="mb-0.5"><strong>Opção:</strong> {(item as any).selectedVariation}</p>}
                        {(item as any).customName && <p className="mb-0.5"><strong>Nome:</strong> {(item as any).customName}</p>}
                        {(item as any).customPhrase && <p className="mb-0.5"><strong>Frase:</strong> {(item as any).customPhrase}</p>}
                        {(item as any).customFile && (
                          <p className="mb-0.5">
                            <strong>Img/Anexo:</strong>{" "}
                            <a href={(item as any).customFile} target="_blank" rel="noopener noreferrer" className="text-sky-600 hover:underline font-bold">
                              [Ver Arquivo]
                            </a>
                          </p>
                        )}
                        {(item as any).customNotes && <p className="mb-0.5 text-neutral-500 italic"><strong>Obs:</strong> {(item as any).customNotes}</p>}
                        {(item as any).appliedWholesaleTierLabel && (
                          <p className="mb-1 text-[10px] font-bold text-emerald-700 uppercase tracking-wider">
                            Faixa: {(item as any).appliedWholesaleTierLabel}
                          </p>
                        )}
                        {totals.selectedAddons.length > 0 && (
                          <div className="mt-2 pt-2 border-t border-slate-200 space-y-1">
                            <span className="block text-[9px] font-black text-[#0F2C59] uppercase tracking-widest">Adicionais</span>
                            {totals.selectedAddons.map((addon) => (
                              <div key={addon.addonId} className="flex justify-between items-center text-[11px] text-slate-700">
                                <span>
                                  + {addon.quantity > 1 ? `${addon.quantity}x ` : ""}{addon.name} ({getAddonChargeModeLabel(addon.chargeMode, true)})
                                </span>
                                <span className="font-mono font-bold text-slate-900">{formatCurrency(addon.totalPrice)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        {Array.isArray((item as any).personalizationList) && (item as any).personalizationList.length > 0 && (
                          <div className="mt-2 pt-2 border-t border-slate-200 space-y-1">
                            <span className="block text-[9px] font-black text-[#0F2C59] uppercase tracking-widest">
                              Personalizações Individuais ({(item as any).personalizationList.length} / {totals.itemQty})
                            </span>
                            <ol className="text-[11px] text-slate-700 pl-4 list-decimal space-y-0.5">
                              {(item as any).personalizationList.map((entry: string, pIdx: number) => (
                                <li key={pIdx} className="break-words">{entry}</li>
                              ))}
                            </ol>
                          </div>
                        )}
                        {!((item as any).appliedWholesaleTierLabel || (item as any).selectedVariation || (item as any).customName || (item as any).customPhrase || (item as any).customFile || (item as any).customNotes || totals.selectedAddons.length > 0 || (Array.isArray((item as any).personalizationList) && (item as any).personalizationList.length > 0)) && (
                          <span className="text-gray-400 italic">Padrão</span>
                        )}
                      </div>

                      <div className="flex gap-6 border-t border-slate-50 pt-3">
                        <div className="space-y-1">
                          <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">Qtd</label>
                          <div className="text-[14px] font-bold text-slate-600">{totals.itemQty}</div>
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">Unitário</label>
                          <div className="text-[14px] text-slate-500 font-mono">{formatCurrency(totals.baseUnitPrice)}</div>
                        </div>
                        <div className="space-y-1 ml-auto text-right">
                          <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">Total do Item</label>
                          <div className="text-[14px] font-bold text-slate-800 font-mono">{formatCurrency(totals.totalItem)}</div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Summary */}
              <div className="flex flex-col gap-6 mb-12 bg-slate-50 border border-slate-100 p-6 rounded-2xl items-end">
                <div className="w-full md:w-64 flex flex-col gap-6 text-right font-sans">
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">Subtotal</label>
                    <div className="text-[15px] font-black text-slate-700 font-mono">{formatCurrency(subtotal)}</div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">
                      {isPickupOrder ? "Taxa de Retirada" : "Frete / Entrega"}
                    </label>
                    <div className="text-[15px] font-black text-slate-700 font-mono">
                      {isPickupOrder
                        ? pickupFee > 0
                          ? formatCurrency(pickupFee)
                          : "Grátis"
                        : formatCurrency(shipping)}
                    </div>
                  </div>

                  <div className="space-y-1 pt-6 border-t border-slate-200">
                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest leading-none">Total Geral</label>
                    <div className="text-2xl font-black text-slate-900 font-mono">{formatCurrency(order.total)}</div>
                  </div>
                </div>
              </div>

              {/* Footer Area */}
              <div className="text-gray-500 text-xs mt-auto">
                <p className="font-bold mb-2 uppercase">
                  Observações e Informações Importantes
                </p>
                <p className="mb-4 whitespace-pre-wrap">
                  {order.observations || "Nenhuma observação."}
                </p>
                <p className="italic">{settings.receipt_footer || ""}</p>
              </div>
            </>
          )}
        </div>

        {/* Footer for desktop view - Not Printed */}
        <div className="p-8 bg-slate-50 border-t border-[#F0E6D2] print:hidden text-center">
          <p className="text-[10px] text-[#A09898] font-bold uppercase tracking-widest">
            Sistema de Gestão Madrinha © 2025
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
          }
          body > *:not(.thermal-print-portal-root) {
            display: none !important;
          }
          .thermal-print-portal-root {
            position: static !important;
            inset: auto !important;
            display: block !important;
            width: ${receiptType === "coupon" ? "58mm" : "100%"} !important;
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
          }
          .print\\:hidden {
            display: none !important;
          }
          #printable-receipt {
            visibility: visible !important;
            display: block !important;
            padding: 0 !important;
            margin: 0 !important;
            width: ${receiptType === "coupon" ? "58mm" : "100%"} !important;
            max-width: ${receiptType === "coupon" ? "58mm" : "none"} !important;
          }
          @page {
            margin: ${receiptType === "coupon" ? "0mm" : "10mm"};
            size: ${receiptType === "coupon" ? "58mm auto" : "auto"};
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
