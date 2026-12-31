import { Order, CompanyId } from '@lapallyra/contracts';
import { safeParseDate } from '@lapallyra/domain-rules';

export const THERMAL_PAPER_WIDTH_MM = 58;
export const THERMAL_PAPER_HEIGHT_MM = 210; // Mantido por compatibilidade com configurações antigas
export const THERMAL_OUTER_MARGIN_MM = 0;
export const THERMAL_SIDE_MARGIN_MM = 5;
export const THERMAL_VERTICAL_MARGIN_MM = 4;
export const THERMAL_BOTTOM_FEED_MM = 6; // Avanço extra antes do corte/serrilha
export const THERMAL_MIN_HEIGHT_MM = 40;
export const THERMAL_MAX_HEIGHT_MM = 5000; // Limite seguro abaixo do teto PDF (~5.080 mm)
export const THERMAL_INNER_MARGIN_MM = THERMAL_SIDE_MARGIN_MM;
export const THERMAL_CONTENT_WIDTH_MM = THERMAL_PAPER_WIDTH_MM - THERMAL_SIDE_MARGIN_MM * 2;
export const THERMAL_PIX_QR_SIZE_MM = 30;

/**
 * Calcula a altura contínua final (em mm) do cupom térmico de 58 mm,
 * garantindo espaço seguro para corte e evitando alturas fixas/quebras.
 */
export const computeThermalContinuousHeightMm = (
  measuredContentHeightMm: number,
  extraBottomFeedMm: number = THERMAL_BOTTOM_FEED_MM
): number => {
  const safeContent = Number.isFinite(measuredContentHeightMm) && measuredContentHeightMm > 0
    ? measuredContentHeightMm
    : THERMAL_MIN_HEIGHT_MM;
  const safeExtra = Number.isFinite(extraBottomFeedMm) && extraBottomFeedMm >= 0
    ? extraBottomFeedMm
    : 0;
  return Math.min(
    THERMAL_MAX_HEIGHT_MM,
    Math.max(THERMAL_MIN_HEIGHT_MM, Math.ceil(safeContent + safeExtra))
  );
};

export interface ThermalPrintConfig {
  autoPrintEnabled: boolean;
  autoPrintAdminOrders: boolean;
  autoPrintSiteOrders: boolean;
  autoCloseAfterPrint: boolean;
  copies: 1 | 2;
  paperWidthMm: 58;
  paperHeightMm: 210;
}

const CONFIG_STORAGE_KEY = 'atelie_thermal_print_config_v1';
const PRINTED_ORDERS_STORAGE_KEY = 'atelie_auto_printed_orders_v1';
const PENDING_PRINT_QUEUE_STORAGE_KEY = 'atelie_pending_print_queue_v1';
const MAX_STORED_PRINTED_KEYS = 200;
const MAX_PENDING_PRINT_JOBS = 30;
const LISTENER_MAX_ORDER_AGE_MS = 2 * 60 * 60 * 1000; // 2 hours

export const DEFAULT_THERMAL_PRINT_CONFIG: ThermalPrintConfig = {
  autoPrintEnabled: true,
  autoPrintAdminOrders: true,
  autoPrintSiteOrders: true,
  autoCloseAfterPrint: true,
  copies: 1,
  paperWidthMm: THERMAL_PAPER_WIDTH_MM,
  paperHeightMm: THERMAL_PAPER_HEIGHT_MM,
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
      paperWidthMm: THERMAL_PAPER_WIDTH_MM,
      paperHeightMm: THERMAL_PAPER_HEIGHT_MM,
    };
  } catch {
    return { ...DEFAULT_THERMAL_PRINT_CONFIG };
  }
};

export const saveThermalPrintConfig = (
  patch: Partial<ThermalPrintConfig>
): ThermalPrintConfig => {
  const current = getThermalPrintConfig();
  const next: ThermalPrintConfig = {
    ...current,
    ...patch,
    copies: (patch.copies ?? current.copies) === 2 ? 2 : 1,
    paperWidthMm: THERMAL_PAPER_WIDTH_MM,
    paperHeightMm: THERMAL_PAPER_HEIGHT_MM,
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
  try {
    const keys = resolveOrderKeys(order);
    if (keys.length === 0) return false;
    if (keys.some((k) => inMemoryPrintedKeys.has(k))) return true;

    const stored = getStoredPrintedKeys();
    return keys.some((k) => stored.includes(k));
  } catch {
    return false;
  }
};

export const markOrderAsAutoPrinted = (order: Partial<Order> | null | undefined): void => {
  try {
    const keys = resolveOrderKeys(order);
    if (keys.length === 0) return;

    keys.forEach((k) => inMemoryPrintedKeys.add(k));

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

export const clearAutoPrintedCacheForTest = (): void => {
  inMemoryPrintedKeys.clear();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(PRINTED_ORDERS_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
};

export const shouldAutoPrintOrder = (
  order: Partial<Order> | null | undefined,
  triggerOrigin: 'admin' | 'listener',
  nowMs: number = Date.now()
): boolean => {
  if (!order) return false;
  const config = getThermalPrintConfig();
  if (!config.autoPrintEnabled) return false;

  const normalizedStatus = String(order.status || '').toLowerCase().trim();
  if (triggerOrigin === 'listener' && (normalizedStatus === 'quote' || normalizedStatus === 'cancelled' || normalizedStatus === 'cancelado')) {
    return false;
  }

  // Prevent old orders from re-printing automatically on reconnect or cache reset
  if (triggerOrigin === 'listener' && order.createdAt) {
    const createdDate = safeParseDate(order.createdAt);
    if (createdDate) {
      const ageMs = nowMs - createdDate.getTime();
      if (ageMs > LISTENER_MAX_ORDER_AGE_MS) {
        return false;
      }
    }
  }

  const isAdminSource = triggerOrigin === 'admin' || String(order.source || '').toLowerCase() === 'admin';
  if (isAdminSource && !config.autoPrintAdminOrders) return false;
  if (!isAdminSource && !config.autoPrintSiteOrders) return false;

  if (hasOrderBeenAutoPrinted(order)) return false;

  return true;
};

export interface PendingPrintJob {
  order: Order;
  autoPrint: boolean;
}

export const loadPendingPrintQueue = (): PendingPrintJob[] => {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(PENDING_PRINT_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((job) => job && job.order && (job.order.id || job.order.code))
      .map((job) => ({
        order: job.order as Order,
        autoPrint: Boolean(job.autoPrint),
      }))
      .slice(0, MAX_PENDING_PRINT_JOBS);
  } catch {
    return [];
  }
};

export const savePendingPrintQueue = (jobs: PendingPrintJob[]): void => {
  try {
    if (typeof localStorage === 'undefined') return;
    const trimmed = Array.isArray(jobs) ? jobs.slice(0, MAX_PENDING_PRINT_JOBS) : [];
    localStorage.setItem(PENDING_PRINT_QUEUE_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota or private-mode errors
  }
};

export const findRecoverablePrintOrders = (
  orders: Order[],
  nowMs: number = Date.now()
): Order[] => {
  if (!Array.isArray(orders)) return [];
  return orders.filter((order) => shouldAutoPrintOrder(order, 'listener', nowMs));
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
  paymentModality: 'full',
  hasSignal: false,
  signalValue: 0,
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
