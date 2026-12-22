import React from "react";
import { Order } from "../../types";
import { formatOrderDateBR } from "../../lib/dateUtils";
import { resolveOrderCode } from "../../utils/orderDocumentUtils";
import { OFFICIAL_COMPANY_NAME } from "../../config/company";
import { ImageWithFallback } from "../ImageWithFallback";

export interface OrderProductionLabelProps {
  order: Order;
  productName?: string;
  quantity?: number;
  unitLabel?: string;
  logoUrl?: string;
  storeName?: string;
  qrDataUrl?: string | null;
  heightMm?: number;
}

/**
 * Independent 58mm identification label for orders and packaging.
 * Strictly contains NO financial information.
 */
export const OrderProductionLabel: React.FC<OrderProductionLabelProps> = ({
  order,
  productName,
  quantity,
  unitLabel,
  logoUrl,
  storeName,
  qrDataUrl,
  heightMm = 70,
}) => {
  const orderCode = resolveOrderCode(order);
  const firstItem = Array.isArray(order.items) ? order.items[0] : undefined;
  const resolvedProductName =
    productName || String(firstItem?.product_name || (firstItem as any)?.name || "Produto").trim();
  const resolvedQty =
    typeof quantity === "number" && quantity > 0
      ? quantity
      : Math.max(1, Number(firstItem?.quantity) || 1);
  const dueDateLabel = formatOrderDateBR(order.deliveryDate) || "A combinar";
  const resolvedStoreName = String(storeName || OFFICIAL_COMPANY_NAME).trim();
  const hasQr = Boolean(qrDataUrl && String(order.trackingToken || "").trim());

  return (
    <div
      className="label-58-sheet bg-white text-black font-sans flex flex-col items-center justify-between box-border overflow-hidden border border-slate-300 print:border-none"
      style={{
        width: "58mm",
        minHeight: `${heightMm}mm`,
        height: `${heightMm}mm`,
        padding: "2.5mm",
      }}
    >
      {/* 1. Logo */}
      <div className="w-full flex flex-col items-center pb-1.5 border-b border-black">
        {logoUrl ? (
          <ImageWithFallback
            src={logoUrl}
            alt={resolvedStoreName}
            className="w-auto max-w-[36mm] object-contain"
            style={{ maxHeight: heightMm <= 45 ? "7mm" : "10mm" }}
          />
        ) : (
          <span className="text-[8px] font-bold uppercase tracking-wide text-center leading-tight">
            {resolvedStoreName}
          </span>
        )}
      </div>

      {/* 2. Code, Customer, Product, Quantity, Unit, Due Date */}
      <div className="w-full flex-1 flex flex-col justify-center gap-1 py-1 text-left">
        <p className="text-center text-[15px] font-black leading-none tracking-tight">
          #{orderCode}
        </p>

        <p className="text-[9.5px] font-bold leading-snug break-words">
          Cliente: <span className="font-semibold">{order.customerName || "Cliente"}</span>
        </p>

        <p className="text-[9px] leading-snug break-words">
          <span className="font-black">{resolvedQty}x</span> {resolvedProductName}
        </p>

        {unitLabel && (
          <p className="text-[8.5px] font-bold leading-tight break-words border-l-2 border-black pl-1">
            {unitLabel}
          </p>
        )}

        <p className="text-[9px] font-bold tabular-nums leading-tight">
          Prazo: {dueDateLabel}
        </p>
      </div>

      {/* 3. Optional Tracking QR Code */}
      {hasQr && qrDataUrl && heightMm >= 55 && (
        <div className="w-full flex flex-col items-center pt-1 border-t border-dashed border-black">
          <img
            src={qrDataUrl}
            alt="QR Code de acompanhamento"
            style={{ width: heightMm <= 65 ? "14mm" : "18mm", height: heightMm <= 65 ? "14mm" : "18mm" }}
            className="block"
          />
          <span className="text-[6.5px] font-medium leading-tight mt-0.5">
            Acompanhe seu pedido
          </span>
        </div>
      )}
    </div>
  );
};
