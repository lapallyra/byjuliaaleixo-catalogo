import { Customer, Order } from "@lapallyra/contracts";

/**
 * Normalizes a phone number by removing non-numeric characters.
 */
export const normalizePhone = (phone?: string): string => {
  if (!phone) return '';
  return phone.replace(/\D/g, '');
};

const normalizeNameKey = (value?: string): string => {
  if (!value) return '';
  return value.toLowerCase().trim();
};

const findUniqueMatch = (
  customers: Customer[],
  predicate: (c: Customer) => boolean
): Customer | undefined => {
  let matched: Customer | undefined;
  for (const c of customers) {
    if (predicate(c)) {
      if (matched) return undefined; // Ambiguous (e.g., multiple departments sharing CNPJ/email/phone)
      matched = c;
    }
  }
  return matched;
};

/**
 * Resolves the customer for a given order using customerId exclusively when present.
 * Legacy fallbacks (email, cpfCnpj, phone, name) apply ONLY when the order has no customerId
 * and the match is unambiguous across customers (preventing PJ departments from mixing).
 */
export const resolveOrderCustomer = (order: Order, customers: Customer[]): Customer | undefined => {
  // 1. Direct match by customerId (strictly isolated)
  if (order.customerId) {
    return customers.find(c => c.id === order.customerId);
  }

  // 2. Unambiguous fallback strictly for legacy orders without customerId
  const orderEmail = order.customerEmail?.toLowerCase().trim();
  const orderCpf = normalizePhone(order.customerCpfCnpj);
  const orderPhone = normalizePhone(order.contact);
  const orderName = normalizeNameKey(order.customerName);

  if (orderEmail) {
    const byEmail = findUniqueMatch(customers, c => c.email?.toLowerCase().trim() === orderEmail);
    if (byEmail) return byEmail;
  }

  if (orderCpf) {
    const byCpf = findUniqueMatch(customers, c => normalizePhone(c.cpfCnpj) === orderCpf);
    if (byCpf) return byCpf;
  }

  if (orderPhone) {
    const byPhone = findUniqueMatch(customers, c => normalizePhone(c.contact || c.phone) === orderPhone);
    if (byPhone) return byPhone;
  }

  if (orderName) {
    const byName = findUniqueMatch(
      customers,
      c =>
        normalizeNameKey(c.name) === orderName ||
        normalizeNameKey(c.tradeName) === orderName ||
        normalizeNameKey(c.legalName) === orderName
    );
    if (byName) return byName;
  }

  return undefined;
};

/**
 * Checks if an order belongs to a specific customer.
 * When `order.customerId` is present, strictly compares IDs so departments sharing
 * the same CNPJ keep independent order histories.
 * When `allCustomers` is provided for legacy orders without `customerId`, avoids
 * attributing ambiguous CNPJ/email/phone matches to multiple records.
 */
export const isOrderFromCustomer = (
  order: Order,
  customer: Customer,
  allCustomers?: Customer[]
): boolean => {
  if (order.customerId) {
    return order.customerId === customer.id;
  }

  if (Array.isArray(allCustomers) && allCustomers.length > 0) {
    const resolved = resolveOrderCustomer(order, allCustomers);
    return resolved?.id === customer.id;
  }

  const orderEmail = order.customerEmail?.toLowerCase().trim();
  const orderCpf = normalizePhone(order.customerCpfCnpj);
  const orderPhone = normalizePhone(order.contact);
  const orderName = normalizeNameKey(order.customerName);

  const custEmail = customer.email?.toLowerCase().trim();
  const custCpf = normalizePhone(customer.cpfCnpj);
  const custPhone = normalizePhone(customer.contact || customer.phone);
  const custName = normalizeNameKey(customer.name);
  const custTrade = normalizeNameKey(customer.tradeName);

  return (
    Boolean(custEmail && orderEmail === custEmail) ||
    Boolean(custCpf && orderCpf === custCpf) ||
    Boolean(custPhone && orderPhone === custPhone) ||
    Boolean(orderName && (orderName === custName || orderName === custTrade))
  );
};
