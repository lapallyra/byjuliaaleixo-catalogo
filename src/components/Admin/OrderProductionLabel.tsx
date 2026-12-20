import React, { useEffect, useRef } from "react";
import JsBarcode from "jsbarcode";
import { Order } from "../../types";

interface OrderProductionLabelProps {
  order: Order;
}

export const OrderProductionLabel: React.FC<OrderProductionLabelProps> = ({ order }) => {
  const barcodeRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (barcodeRef.current && order.code) {
      JsBarcode(barcodeRef.current, order.code, {
        format: "CODE128",
        width: 2,
        height: 40,
        displayValue: false,
        margin: 0,
      });
    }
  }, [order.code]);

  // Block 1: Get first product name + compact selected addons summary
  const firstItem = order.items?.[0];
  const productName = firstItem?.product_name || "Produto Sem Nome";
  const allAddonLabels = (order.items || [])
    .flatMap((it) => (Array.isArray(it?.selectedAddons) ? it.selectedAddons : []))
    .filter((a: any) => a && typeof a === "object" && a.name)
    .map((a: any) => `${a.quantity > 1 ? `${a.quantity}x ` : ""}${a.name}`);
  const firstPersonalizationList = Array.isArray((firstItem as any)?.personalizationList)
    ? ((firstItem as any).personalizationList as string[]).filter(Boolean)
    : [];

  return (
    <div className="w-[80mm] h-[40mm] p-[2mm] bg-white text-black font-sans flex flex-col justify-between box-border overflow-hidden print:m-0">
      {/* HEADER */}
      <div className="text-[10px] font-bold">
        {order.code}
      </div>

      {/* BLOCO 1: Product Name */}
      <div className="min-w-0">
        <div className="font-bold text-[13px] truncate" title={productName}>
          {productName}
        </div>
        {allAddonLabels.length > 0 && (
          <div className="text-[8px] font-semibold text-gray-700 truncate">
            + {allAddonLabels.join(", ")}
          </div>
        )}
        {firstPersonalizationList.length > 0 && (
          <div className="text-[7.5px] font-medium text-gray-800 truncate">
            Pers. ({firstPersonalizationList.length}): {firstPersonalizationList.map((t, i) => `${i + 1}.${t}`).join(" | ")}
          </div>
        )}
      </div>

      {/* BLOCO 2: PEDIDO & Number */}
      <div className="flex flex-col">
        <div className="text-[8px] font-bold text-gray-500 uppercase">PEDIDO</div>
        <div className="text-[20px] font-black leading-none">{order.code}</div>
      </div>

      {/* RODAPÉ: Barcode */}
      <div className="mt-auto">
        <svg ref={barcodeRef} className="w-full h-[10mm]"></svg>
        <div className="text-center text-[10px] font-bold mt-[-2px]">{order.code}</div>
      </div>
    </div>
  );
};
