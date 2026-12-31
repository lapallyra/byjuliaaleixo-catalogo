import { Customer, Order } from "@lapallyra/contracts";
import {
  isConfirmedPurchaseOrder,
  isPurchaseWithinSixMonths,
  parseOrderDate,
} from "./customerStatus";

export interface CustomerMetrics {
  ordersCount: number;
  ltv: number;
  avgTicket: number;
  lastPurchaseDate?: Date;
  daysSinceLastPurchase?: number;
  frequency: number;
  segment: 'Novo' | 'Recorrente' | 'VIP' | 'Inativo' | 'Orçamento';
}

export const calculateCustomerMetrics = (
  customer: Customer,
  customerOrders: Order[],
  referenceDate: Date = new Date()
): CustomerMetrics => {
  const confirmedOrders = customerOrders.filter((o) => isConfirmedPurchaseOrder(o));
  const ordersCount = confirmedOrders.length;
  const ltv = confirmedOrders.reduce((sum, o) => sum + (o.total || 0), 0);
  const avgTicket = ordersCount > 0 ? ltv / ordersCount : 0;

  let lastPurchaseDate: Date | undefined;
  for (const order of confirmedOrders) {
    const d = parseOrderDate(order.createdAt);
    if (d && (!lastPurchaseDate || d.getTime() > lastPurchaseDate.getTime())) {
      lastPurchaseDate = d;
    }
  }

  if (!lastPurchaseDate && customerOrders.length === 0 && customer.lastPurchaseDate) {
    const legacy = parseOrderDate(customer.lastPurchaseDate);
    if (legacy) lastPurchaseDate = legacy;
  }

  const daysSinceLastPurchase = lastPurchaseDate
    ? Math.max(
        0,
        Math.floor(
          (referenceDate.getTime() - lastPurchaseDate.getTime()) /
            (1000 * 60 * 60 * 24)
        )
      )
    : undefined;

  const frequency =
    daysSinceLastPurchase !== undefined && ordersCount > 1
      ? Math.floor(daysSinceLastPurchase / ordersCount)
      : 0;

  let segment: CustomerMetrics['segment'] = 'Orçamento';
  if (ordersCount === 0 && !lastPurchaseDate) {
    segment = 'Orçamento';
  } else if (!isPurchaseWithinSixMonths(lastPurchaseDate, referenceDate)) {
    segment = 'Inativo';
  } else if (ltv > 2000 || ordersCount > 10) {
    segment = 'VIP';
  } else if (ordersCount > 1) {
    segment = 'Recorrente';
  } else {
    segment = 'Novo';
  }

  return {
    ordersCount,
    ltv,
    avgTicket,
    lastPurchaseDate,
    daysSinceLastPurchase,
    frequency,
    segment,
  };
};
