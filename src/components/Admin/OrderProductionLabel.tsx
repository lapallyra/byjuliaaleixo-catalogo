import React from "react";
import { Order } from "../../types";
import { formatOrderDateBR } from "../../lib/dateUtils";
import { resolveOrderCode } from "../../utils/orderDocumentUtils";
import { THERMAL_PAPER_WIDTH_MM, THERMAL_SIDE_MARGIN_MM } from "../../utils/thermalPrint";
import { OFFICIAL_COMPANY_NAME } from "../../config/company";
import { ImageWithFallback } from "../ImageWithFallback";

export interface OrderProductionLabelProps {
  order: Order;
  productName?: string;
  quantity?: number;
  unitLabel?: string;
  logoUrl?: string;
  storeName?: string;
  heightMm?: number;
}

/**
 * Independent 58mm identification label for orders and packaging.
 * Strictly contains NO financial information and NO QR Code.
 * Side margins: 5mm each (48mm useful printable width).
 */
export const OrderProductionLabel: React.FC<OrderProductionLabelProps> = ({
  order,
  productName,
  quantity,
  unitLabel,
  logoUrl,
  storeName,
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
  const isCompact = heightMm <= 45;

  return (
    <div
      className="label-58-sheet flex flex-col items-center justify-between box-border border border-slate-300 print:border-none"
      style={{
        width: `${THERMAL_PAPER_WIDTH_MM}mm`,
        minHeight: `${heightMm}mm`,
        padding: `3mm ${THERMAL_SIDE_MARGIN_MM}mm`,
        fontFamily: "Arial, Helvetica, sans-serif",
        color: "#000000",
        backgroundColor: "#FFFFFF",
      }}
    >
      {/* 1. Logo or Store Name */}
      <div className="w-full flex flex-col items-center pb-1.5 border-b border-black">
        {logoUrl ? (
          <ImageWithFallback
            src={logoUrl}
            alt={resolvedStoreName}
            className="w-auto max-w-[36mm] object-contain"
            style={{ maxHeight: isCompact ? "6.5mm" : "10mm" }}
          />
        ) : (
          <span
            className="font-bold uppercase text-center leading-tight break-words"
            style={{ fontSize: "9pt" }}
          >
            {resolvedStoreName}
          </span>
        )}
      </div>

      {/* 2. Identification Details (Code, Customer, Product, Quantity, Unit, Due Date) */}
      <div className="w-full flex-1 flex flex-col justify-center items-center gap-1 py-1 text-center break-words">
        <p
          className="font-bold leading-none"
          style={{ fontSize: isCompact ? "12pt" : "14pt" }}
        >
          #{orderCode}
        </p>

        <p className="font-bold leading-snug break-words w-full" style={{ fontSize: "10pt" }}>
          {order.customerName || "Cliente"}
        </p>

        <p className="leading-snug break-words w-full" style={{ fontSize: "10pt" }}>
          <span className="font-bold">{resolvedQty}x</span> {resolvedProductName}
        </p>

        {unitLabel && (
          <p className="font-bold leading-snug break-words w-full" style={{ fontSize: "9pt" }}>
            {unitLabel}
          </p>
        )}

        <p className="font-bold leading-tight w-full" style={{ fontSize: "10pt" }}>
          Prazo: {dueDateLabel}
        </p>
      </div>
    </div>
  );
};
