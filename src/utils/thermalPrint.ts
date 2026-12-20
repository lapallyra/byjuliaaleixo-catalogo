import { Order, CompanyId } from '../types';

export interface ThermalPrintConfig {
  autoPrintEnabled: boolean;
  autoPrintAdminOrders: boolean;
  autoPrintSiteOrders: boolean;
  autoCloseAfterPrint: boolean;
  copies: 1 | 2;
  paperWidthMm: 58;
}

const CONFIG_STORAGE_KEY = 'atelie_thermal_print_config_v1';
const PRINTED_ORDERS_STORAGE_KEY = 'atelie_auto_printed_orders_v1';
const MAX_STORED_PRINTED_KEYS = 200;

export const DEFAULT_THERMAL_PRINT_CONFIG: ThermalPrintConfig = {
  autoPrintEnabled: true,
  autoPrintAdminOrders: true,
  autoPrintSiteOrders: true,
  autoCloseAfterPrint: true,
  copies: 1,
  paperWidthMm: 58,
};

const inMemoryPrintedKeys = new Set<string>();

export const getThermalPrintConfig = (): ThermalPrintConfig => {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_THERMAL_PRINT_CONFIG };
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_THERMAL_PRINT_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      autoPrintEnabled:
        typeof parsed?.autoPrintEnabled === 'boolean'
          ? parsed.autoPrintEnabled
          : DEFAULT_THERMAL_PRINT_CONFIG.autoPrintEnabled,
      autoPrintAdminOrders:
        typeof parsed?.autoPrintAdminOrders === 'boolean'
          ? parsed.autoPrintAdminOrders
          : DEFAULT_THERMAL_PRINT_CONFIG.autoPrintAdminOrders,
      autoPrintSiteOrders:
        typeof parsed?.autoPrintSiteOrders === 'boolean'
          ? parsed.autoPrintSiteOrders
          : DEFAULT_THERMAL_PRINT_CONFIG.autoPrintSiteOrders,
      autoCloseAfterPrint:
        typeof parsed?.autoCloseAfterPrint === 'boolean'
          ? parsed.autoCloseAfterPrint
          : DEFAULT_THERMAL_PRINT_CONFIG.autoCloseAfterPrint,
      copies: parsed?.copies === 2 ? 2 : 1,
      paperWidthMm: 58,
    };
  } catch {
    return { ...DEFAULT_THERMAL_PRINT_CONFIG };
  }
};

export const saveThermalPrintConfig = (
  patch: Partial<ThermalPrintConfig>
): ThermalPrintConfig => {
  const next: ThermalPrintConfig = {
    ...getThermalPrintConfig(),
    ...patch,
    copies: (patch.copies ?? getThermalPrintConfig().copies) === 2 ? 2 : 1,
    paperWidthMm: 58,
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(next));
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thermal-print-config-changed', { detail: next }));
    }
  } catch {
    // Ignore storage errors
  }
  return next;
};

const getStoredPrintedKeys = (): string[] => {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(PRINTED_ORDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

const resolveOrderKeys = (order: Partial<Order> | null | undefined): string[] => {
  if (!order) return [];
  const keys: string[] = [];
  if (order.id && String(order.id).trim()) {
    keys.push(`id:${String(order.id).trim()}`);
  }
  if (order.code && String(order.code).trim()) {
    keys.push(`code:${String(order.code).trim().toUpperCase()}`);
  }
  return keys;
};

export const hasOrderBeenAutoPrinted = (order: Partial<Order> | null | undefined): boolean => {
  const keys = resolveOrderKeys(order);
  if (keys.length === 0) return false;
  if (keys.some((k) => inMemoryPrintedKeys.has(k))) return true;

  const stored = getStoredPrintedKeys();
  return keys.some((k) => stored.includes(k));
};

export const markOrderAsAutoPrinted = (order: Partial<Order> | null | undefined): void => {
  const keys = resolveOrderKeys(order);
  if (keys.length === 0) return;

  keys.forEach((k) => inMemoryPrintedKeys.add(k));

  try {
    if (typeof localStorage !== 'undefined') {
      const existing = getStoredPrintedKeys();
      const merged = [...existing];
      keys.forEach((k) => {
        if (!merged.includes(k)) merged.push(k);
      });
      const trimmed = merged.slice(-MAX_STORED_PRINTED_KEYS);
      localStorage.setItem(PRINTED_ORDERS_STORAGE_KEY, JSON.stringify(trimmed));
    }
  } catch {
    // Ignore storage errors
  }
};

export const shouldAutoPrintOrder = (
  order: Partial<Order> | null | undefined,
  triggerOrigin: 'admin' | 'listener'
): boolean => {
  if (!order) return false;
  const config = getThermalPrintConfig();
  if (!config.autoPrintEnabled) return false;

  const normalizedStatus = String(order.status || '').toLowerCase().trim();
  if (triggerOrigin === 'listener' && (normalizedStatus === 'quote' || normalizedStatus === 'cancelled')) {
    return false;
  }

  const isAdminSource = triggerOrigin === 'admin' || String(order.source || '').toLowerCase() === 'admin';
  if (isAdminSource && !config.autoPrintAdminOrders) return false;
  if (!isAdminSource && !config.autoPrintSiteOrders) return false;

  if (hasOrderBeenAutoPrinted(order)) return false;

  return true;
};

export const createSampleThermalOrder = (companyId: CompanyId = 'madrinha'): Order => ({
  id: 'TESTE58MM',
  code: 'TESTE58MM',
  companyId,
  customerName: 'Cliente Teste (Impressora 58mm)',
  customerCpfCnpj: '',
  contact: '(44) 99999-0000',
  deliveryType: 'retirada',
  retiradaDate: new Date().toISOString().split('T')[0],
  retiradaTime: '14:00',
  deliveryDate: new Date().toISOString().split('T')[0],
  status: 'novo pedido',
  paymentMethod: 'pix',
  paymentStatus: 'paid',
  hasSignal: true,
  signalValue: 60,
  total: 120,
  shippingCost: 0,
  discount: 10,
  isEmergency: false,
  isWholesale: false,
  observations: 'Teste automático de cupom térmico 58mm.',
  customizationName: 'Maria Clara',
  customizationTheme: 'Jardim Encantado',
  items: [
    {
      id: 'sample-1',
      code: 'PRD01',
      company: companyId,
      product_name: 'Kit Lembrancinha Luxo',
      description: '',
      retail_price: 65,
      current_price: 65,
      wholesale_price: 55,
      wholesale_min_qty: 10,
      original_price: 65,
      image: '',
      category: 'Kits',
      subcategory: '',
      isVisible: true,
      isFeatured: false,
      quantity: 2,
      selectedVariation: 'Rosa Gold',
      customName: 'Maria Clara',
    } as any,
  ],
  createdAt: new Date().toISOString(),
  source: 'admin',
});
