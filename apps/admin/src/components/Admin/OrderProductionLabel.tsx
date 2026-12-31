import React, { useState, useEffect } from "react";
import type { Customer, Order, SiteSettings } from "@lapallyra/contracts";
import { formatCurrency } from "@lapallyra/domain-rules";
import {
  A6_COL_WIDTHS_MM,
  A6_HEIGHT_MM,
  A6_ISOTIPO_SIZE_MM,
  A6_MARGIN_MM,
  A6_WIDTH_MM,
  A6OrderItemRow,
  buildA6OrderRows,
  estimateA6Page1TableBodyLimitMm,
  paginateA6OrderRows,
  resolveA6CompanyBrandInfo,
  resolveOrderCode,
  resolveOrderCustomerDocumentInfo,
  resolveOrderFinancials,
} from "@lapallyra/domain-rules";

export interface OrderProductionLabelProps {
  order: Order;
  settings?: Partial<SiteSettings> | null;
  /** Optional legacy customer doc fetched strictly by order.customerId */
  linkedCustomer?: Partial<Customer> | null;
  /** Optional legacy overrides kept for backwards compatibility */
  logoUrl?: string;
  storeName?: string;
  /** Optional pre-paginated slice for multi-page rendering */
  rows?: A6OrderItemRow[];
  pageIndex?: number;
  totalPages?: number;
  isContinuation?: boolean;
}

/**
 * Shared A6 commercial identification sheet (105 × 148 mm, portrait, 5 mm margins).
 * Used identically for both single-order "Etiqueta A6" and batch "Conferência de Ativos".
 * Strictly contains NO QR Code, NO shadows, NO cards, NO Liquid Glass, and NO neon effects.
 */
export const OrderProductionLabel: React.FC<OrderProductionLabelProps> = ({
  order,
  settings,
  linkedCustomer,
  logoUrl,
  storeName,
  rows,
  pageIndex = 0,
  totalPages = 1,
  isContinuation = false,
}) => {
  const brand = resolveA6CompanyBrandInfo(settings);
  const resolvedLogoUrl = logoUrl || brand.logoUrl;
  const resolvedStoreName = storeName || brand.storeName;
  const orderCode = resolveOrderCode(order);
  const financials = resolveOrderFinancials(order);
  const clientDoc = resolveOrderCustomerDocumentInfo(order, linkedCustomer);
  const pjRespContactLine = [
    clientDoc.responsibleName ? `Resp.: ${clientDoc.responsibleName}` : "",
    clientDoc.contact || "",
  ]
    .filter(Boolean)
    .join(" • ");

  const [isotipoError, setIsotipoError] = useState(false);
  const [logoError, setLogoError] = useState(false);

  useEffect(() => {
    setIsotipoError(false);
  }, [brand.isotipoUrl]);

  useEffect(() => {
    setLogoError(false);
  }, [resolvedLogoUrl]);

  const resolvedRows = rows ?? buildA6OrderRows(order);
  const shippingAmount = financials.isPickup ? financials.pickupFee : financials.shipping;
  const shippingLabel = financials.isPickup ? "Retirada" : "Frete";

  return (
    <div
      className="label-a6-sheet bg-white text-[#1B2537] box-border border border-[#D8CEBC] print:border-none flex flex-col"
      style={{
        width: `${A6_WIDTH_MM}mm`,
        height: `${A6_HEIGHT_MM}mm`,
        padding: `${A6_MARGIN_MM}mm`,
        fontFamily: "'Poppins', Arial, sans-serif",
        backgroundColor: "#FFFFFF",
        color: "#1B2537",
        overflow: "hidden",
      }}
    >
      {!isContinuation ? (
        <>
          {/* HEADER: 5×5 cm isotipo left + centered logo/CNPJ/contact right (height strictly 50 mm) */}
          <header
            className="w-full flex items-center gap-[3mm] shrink-0 box-border"
            style={{ height: `${A6_ISOTIPO_SIZE_MM}mm` }}
          >
            {/* Left square 5 × 5 cm isotipo */}
            <div
              className="shrink-0 flex items-center justify-center box-border overflow-hidden"
              style={{
                width: `${A6_ISOTIPO_SIZE_MM}mm`,
                height: `${A6_ISOTIPO_SIZE_MM}mm`,
              }}
            >
              {brand.isotipoUrl && !isotipoError ? (
                <img
                  src={brand.isotipoUrl}
                  alt={resolvedStoreName}
                  loading="eager"
                  decoding="sync"
                  referrerPolicy="no-referrer"
                  onError={() => setIsotipoError(true)}
                  className="block max-w-full max-h-full w-auto h-auto object-contain"
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="w-full h-full flex items-center justify-center border border-[#D4AF37]/60"
                >
                  <div className="w-[14mm] h-[14mm] border border-[#D4AF37] rotate-45" />
                </div>
              )}
            </div>

            {/* Right area: centered logo PNG + CNPJ & contact (never duplicate company name when logo exists) */}
            <div className="flex-1 min-w-0 h-full flex flex-col items-center justify-center text-center">
              {resolvedLogoUrl && !logoError ? (
                <img
                  src={resolvedLogoUrl}
                  alt={resolvedStoreName}
                  loading="eager"
                  decoding="sync"
                  referrerPolicy="no-referrer"
                  onError={() => setLogoError(true)}
                  className="block max-w-full max-h-[26mm] w-auto h-auto object-contain"
                />
              ) : (
                <p
                  className="font-bold text-[#0F2C59] leading-tight break-words w-full"
                  style={{ fontSize: "10pt" }}
                >
                  {resolvedStoreName}
                </p>
              )}

              {(brand.cnpj || brand.contact) && (
                <div
                  className="mt-[2mm] w-full space-y-[0.8mm] text-[#475569] leading-[1.25] break-words"
                  style={{ fontSize: "9pt" }}
                >
                  {brand.cnpj && (
                    <p className="whitespace-nowrap">CNPJ: {brand.cnpj}</p>
                  )}
                  {brand.contact && <p>{brand.contact}</p>}
                </div>
              )}
            </div>
          </header>

          <hr className="w-full border-0 border-t border-[#D4AF37] my-[2.2mm] shrink-0" />

          {/* DADOS DO CLIENTE */}
          <section className="w-full shrink-0">
            <h3
              className="font-bold uppercase tracking-wide text-[#0F2C59] leading-tight mb-[0.8mm]"
              style={{ fontSize: "10pt" }}
            >
              Dados do Cliente
            </h3>
            {clientDoc.isPJ ? (
              <div className="space-y-[0.35mm]">
                <p
                  className="font-bold text-[#1B2537] leading-[1.2] break-words"
                  style={{ fontSize: "9.2pt" }}
                >
                  {clientDoc.tradeName || clientDoc.legalName || clientDoc.displayName}
                </p>
                {clientDoc.tradeName && clientDoc.legalName && (
                  <p
                    className="text-[#1B2537] leading-[1.2] break-words"
                    style={{ fontSize: "8pt" }}
                  >
                    Razão: {clientDoc.legalName}
                  </p>
                )}
                {clientDoc.formattedCnpj && (
                  <p
                    className="text-[#475569] leading-[1.2] break-words"
                    style={{ fontSize: "8pt" }}
                  >
                    CNPJ: {clientDoc.formattedCnpj}
                  </p>
                )}
                {pjRespContactLine && (
                  <p
                    className="text-[#475569] leading-[1.2] break-words"
                    style={{ fontSize: "8pt" }}
                  >
                    {pjRespContactLine}
                  </p>
                )}
              </div>
            ) : (
              <>
                <p
                  className="text-[#1B2537] leading-[1.28] break-words"
                  style={{ fontSize: "10pt" }}
                >
                  {clientDoc.displayName}
                </p>
                {clientDoc.contact && (
                  <p
                    className="text-[#475569] leading-[1.28] break-words"
                    style={{ fontSize: "9pt" }}
                  >
                    {clientDoc.contact}
                  </p>
                )}
              </>
            )}
          </section>

          <hr className="w-full border-0 border-t border-[#D8CEBC] my-[2.2mm] shrink-0" />

          {/* DADOS DO PEDIDO (compact full-width lines) */}
          <section className="w-full shrink-0">
            <h3
              className="font-bold uppercase tracking-wide text-[#0F2C59] leading-tight mb-[0.8mm]"
              style={{ fontSize: "10pt" }}
            >
              Dados do Pedido
            </h3>
            <div
              className="w-full flex items-baseline justify-between gap-[2mm] leading-[1.32]"
              style={{ fontSize: "9pt" }}
            >
              <span className="text-[#1B2537] whitespace-nowrap">
                Pedido: <strong className="text-[#0F2C59]">#{orderCode}</strong>
              </span>
              <span className="text-[#1B2537] whitespace-nowrap">
                Desconto:{" "}
                <strong className={financials.discount > 0 ? "text-[#9F1239]" : "text-[#1B2537]"}>
                  {financials.discount > 0
                    ? `-${formatCurrency(financials.discount)}`
                    : formatCurrency(0)}
                </strong>
              </span>
            </div>
            <div
              className="w-full flex items-baseline justify-between gap-[2mm] leading-[1.35] mt-[0.6mm]"
              style={{ fontSize: "9pt" }}
            >
              <span className="text-[#1B2537] whitespace-nowrap">
                {shippingLabel}: <strong>{formatCurrency(shippingAmount)}</strong>
              </span>
              <span
                className="font-bold text-[#0F2C59] whitespace-nowrap"
                style={{ fontSize: "10pt" }}
              >
                Total: {formatCurrency(financials.total)}
              </span>
            </div>
          </section>

          <hr className="w-full border-0 border-t border-[#D8CEBC] my-[2.2mm] shrink-0" />
        </>
      ) : (
        /* Compact continuation header on additional A6 pages for multi-item orders */
        <div className="w-full flex items-center justify-between gap-2 pb-[2mm] mb-[2mm] border-b border-[#D4AF37] shrink-0">
          <span
            className="font-bold text-[#0F2C59] truncate"
            style={{ fontSize: "10pt" }}
          >
            Pedido #{orderCode} — Continuação
          </span>
          <span
            className="text-[#475569] whitespace-nowrap shrink-0"
            style={{ fontSize: "9pt" }}
          >
            Pág. {pageIndex + 1}/{totalPages}
          </span>
        </div>
      )}

      {/* TABELA DE PRODUTOS (4 columns, Royal Blue header, NO QR Code) */}
      <div className="w-full flex-1 min-h-0 overflow-hidden">
        <table
          className="label-a6-table w-full border-collapse table-fixed"
          style={{ width: "100%" }}
        >
          <thead>
            <tr className="bg-[#0F2C59] text-white">
              <th
                className="py-[1.6mm] px-[1.2mm] text-left font-bold uppercase leading-[1.15] align-middle"
                style={{ width: `${A6_COL_WIDTHS_MM.status}mm`, fontSize: "8.2pt" }}
              >
                Status
              </th>
              <th
                className="py-[1.6mm] px-[1.2mm] text-left font-bold uppercase leading-[1.15] align-middle"
                style={{ width: `${A6_COL_WIDTHS_MM.name}mm`, fontSize: "8.2pt" }}
              >
                Nome do Produto
              </th>
              <th
                className="py-[1.6mm] px-[0.8mm] text-center font-bold uppercase leading-[1.15] align-middle"
                style={{ width: `${A6_COL_WIDTHS_MM.qty}mm`, fontSize: "8.2pt" }}
              >
                Qtd
              </th>
              <th
                className="py-[1.6mm] px-[1mm] text-center font-bold uppercase leading-[1.15] align-middle"
                style={{ width: `${A6_COL_WIDTHS_MM.delivery}mm`, fontSize: "8.2pt" }}
              >
                Dt. de Entrega
              </th>
            </tr>
          </thead>
          <tbody>
            {resolvedRows.length === 0 ? (
              <tr className="border-b border-[#E2D9C8]">
                <td
                  colSpan={4}
                  className="py-[3mm] px-[1.5mm] text-center text-[#64748B]"
                  style={{ fontSize: "9pt" }}
                >
                  Nenhum produto informado.
                </td>
              </tr>
            ) : (
              resolvedRows.map((row, idx) => (
                <tr
                  key={`a6-row-${idx}`}
                  className="border-b border-[#E2D9C8] align-top"
                  style={{ breakInside: "avoid", pageBreakInside: "avoid" }}
                >
                  <td
                    className="py-[1.5mm] px-[1.2mm] text-[#0F2C59] font-medium leading-[1.22] break-words"
                    style={{ fontSize: "8.8pt" }}
                  >
                    {row.status}
                  </td>
                  <td
                    className="py-[1.5mm] px-[1.2mm] text-[#1B2537] leading-[1.22] break-words"
                    style={{ fontSize: "9.2pt" }}
                  >
                    {row.productName}
                  </td>
                  <td
                    className="py-[1.5mm] px-[0.8mm] text-center font-bold text-[#1B2537] leading-[1.22] whitespace-nowrap"
                    style={{ fontSize: "9.5pt" }}
                  >
                    {row.quantity}
                  </td>
                  <td
                    className="py-[1.5mm] px-[1mm] text-center text-[#1B2537] leading-[1.22] whitespace-nowrap tabular-nums"
                    style={{ fontSize: "8.8pt" }}
                  >
                    {row.deliveryDate}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Subtle page indicator only when a single order spans multiple A6 pages */}
      {totalPages > 1 && !isContinuation && (
        <div
          className="w-full pt-[1mm] text-right text-[#64748B] shrink-0"
          style={{ fontSize: "9pt" }}
        >
          Pág. {pageIndex + 1}/{totalPages}
        </div>
      )}
    </div>
  );
};

export function splitOrderIntoA6Pages(
  order: Order,
  linkedCustomer?: Partial<Customer> | null
): A6OrderItemRow[][] {
  const clientDoc = resolveOrderCustomerDocumentInfo(order, linkedCustomer);
  const page1Limit = estimateA6Page1TableBodyLimitMm(clientDoc);
  return paginateA6OrderRows(buildA6OrderRows(order), page1Limit);
}
