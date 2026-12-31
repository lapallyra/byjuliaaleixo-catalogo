import type { Customer, Insumo, Order, Product } from "@lapallyra/contracts";

export const OFFLINE_GRANT_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours after last online auth

export type OfflineSnapshotKind = "clients" | "products" | "orders" | "insumos";

export interface OfflineClientSummary {
  id: string;
  name: string;
  phoneMasked: string;
  city: string;
  state: string;
  personType: string;
  companyName: string;
  updatedAt: string;
}

export interface OfflineProductSummary {
  id: string;
  name: string;
  company: string;
  category: string;
  retailPrice: number;
  wholesalePrice: number;
  stock: number | null;
  active: boolean;
  updatedAt: string;
}

export interface OfflineOrderItemSummary {
  productId?: string;
  name: string;
  quantity: number;
  price: number;
  variation?: string;
}

export interface OfflineChecklistUnitSummary {
  id: string;
  label: string;
  completed: boolean;
  locked?: boolean;
  gender?: string;
}

export interface OfflineOrderSummary {
  id: string;
  code: string;
  customerId: string;
  customerName: string;
  status: string;
  paymentStatus: string;
  total: number;
  deliveryDate: string;
  deliveryMethod: string;
  observations: string;
  items: OfflineOrderItemSummary[];
  productionUnitChecklist: OfflineChecklistUnitSummary[];
  producedUnits: number;
  totalUnits: number;
  updatedAt: string; // version marker for optimistic concurrency
  isLocalDraft?: boolean;
}

export interface OfflineInsumoSummary {
  id: string;
  name: string;
  category: string;
  unit: string;
  currentStock: number;
  minStock: number;
  status: "ok" | "low" | "critical";
  updatedAt: string;
}

export type OfflineQueueOpType =
  | "create_order_draft"
  | "update_order_draft"
  | "checklist_progress";

export type OfflineQueueStatus =
  | "pending"
  | "syncing"
  | "conflict"
  | "error"
  | "session_expired"
  | "synced";

export interface OfflineQueueItem {
  id: string; // unique client mutation ID (also used as idempotencyKey)
  userScope: string;
  deviceId: string;
  type: OfflineQueueOpType;
  targetId?: string; // server order ID or local draft ID
  baseVersion?: string | null; // expectedUpdatedAt for conflict detection
  payload: Record<string, any>;
  summary: string;
  status: OfflineQueueStatus;
  attempts: number;
  lastError?: string;
  serverUpdatedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OfflineDraftOrder {
  localId: string; // e.g., draft_<uuid>
  serverOrderId?: string;
  userScope: string;
  deviceId: string;
  customerId?: string;
  customerName: string;
  deliveryDate?: string;
  deliveryMethod?: string;
  observations?: string;
  items: OfflineOrderItemSummary[];
  total: number;
  baseVersion?: string | null;
  status: "draft_local" | "pending_sync" | "synced" | "conflict";
  createdAt: string;
  updatedAt: string;
}

export interface OfflineAuthGrant {
  userScope: string;
  userEmailMasked: string;
  displayName: string;
  role: string;
  deviceId: string;
  authorizedAt: string;
  expiresAt: string;
  hasPin: boolean;
  authMethod?: "passphrase" | "session_auto";
  pbkdf2Iterations?: number;
  migratedFromLegacyAt?: string;
  lastSyncedAt?: string;
}

function toIsoSafe(value: any): string {
  if (!value) return "";
  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (typeof value?.toDate === "function") {
    try {
      return value.toDate().toISOString();
    } catch {
      return "";
    }
  }
  if (typeof value?.seconds === "number") {
    return new Date(value.seconds * 1000).toISOString();
  }
  return "";
}

export function maskPhoneForOffline(raw?: string | null): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length < 4) return "—";
  const last4 = digits.slice(-4);
  if (digits.length >= 10) {
    return `(${digits.slice(0, 2)}) ••••-${last4}`;
  }
  return `••••-${last4}`;
}

export function maskEmailForOffline(raw?: string | null): string {
  const clean = String(raw || "").trim();
  const atIdx = clean.indexOf("@");
  if (atIdx <= 0) return "";
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  return `${local.slice(0, Math.min(2, local.length))}***@${domain}`;
}

// Data minimization: strips raw CPF/CNPJ, bank details, tokens, and gateway payloads.
export function sanitizeClientsForOffline(clients: Customer[]): OfflineClientSummary[] {
  return (Array.isArray(clients) ? clients : []).slice(0, 500).map((c: any) => ({
    id: String(c.id || ""),
    name: String(c.name || c.fullName || c.legalName || "Cliente"),
    phoneMasked: maskPhoneForOffline(c.phone || c.whatsapp || c.contactPhone),
    city: String(c.city || c.address?.city || ""),
    state: String(c.state || c.address?.state || ""),
    personType: String(c.personType || "PF"),
    companyName: String(c.tradeName || c.legalName || c.companyName || ""),
    updatedAt: toIsoSafe(c.updatedAt || c.createdAt),
  }));
}

export function sanitizeProductsForOffline(products: Product[]): OfflineProductSummary[] {
  return (Array.isArray(products) ? products : []).slice(0, 500).map((p: any) => ({
    id: String(p.id || ""),
    name: String(p.product_name || p.name || "Produto"),
    company: String(p.company || "madrinha"),
    category: String(p.category || ""),
    retailPrice: Number(p.retail_price || p.price || 0) || 0,
    wholesalePrice: Number(p.wholesale_price || 0) || 0,
    stock: typeof p.stock === "number" ? p.stock : null,
    active: p.active !== false,
    updatedAt: toIsoSafe(p.updatedAt || p.createdAt),
  }));
}

export function sanitizeOrdersForOffline(orders: Order[]): OfflineOrderSummary[] {
  return (Array.isArray(orders) ? orders : []).slice(0, 300).map((o: any) => {
    const items: OfflineOrderItemSummary[] = (Array.isArray(o.items) ? o.items : []).map(
      (it: any) => ({
        productId: it?.productId || it?.id || undefined,
        name: String(it?.name || it?.product_name || "Item"),
        quantity: Number(it?.quantity || 1) || 1,
        price: Number(it?.price ?? it?.unitPrice ?? 0) || 0,
        variation: typeof it?.variation === "string" ? it.variation : undefined,
      })
    );

    const checklist: OfflineChecklistUnitSummary[] = (
      Array.isArray(o.productionUnitChecklist) ? o.productionUnitChecklist : []
    ).map((u: any) => ({
      id: String(u?.id || ""),
      label: String(u?.label || u?.name || u?.title || "Unidade"),
      completed: Boolean(u?.completed),
      locked: Boolean(u?.locked),
      gender: typeof u?.gender === "string" ? u.gender : undefined,
    }));

    return {
      id: String(o.id || ""),
      code: String(o.code || o.id || ""),
      customerId: String(o.customerId || ""),
      customerName: String(o.customerName || "Cliente"),
      status: String(o.status || "waiting_payment"),
      paymentStatus: String(o.paymentStatus || "pending"),
      total: Number(o.total || 0) || 0,
      deliveryDate: String(o.deliveryDate || o.expectedDeliveryDate || ""),
      deliveryMethod: String(o.deliveryMethod || ""),
      observations: String(o.observations || o.customerObservations || "").slice(0, 400),
      items,
      productionUnitChecklist: checklist,
      producedUnits: Number(o.producedUnits || checklist.filter((u) => u.completed).length || 0),
      totalUnits: Number(o.totalUnits || checklist.length || 0),
      updatedAt: toIsoSafe(o.updatedAt || o.createdAt),
    };
  });
}

export function sanitizeInsumosForOffline(insumos: Insumo[]): OfflineInsumoSummary[] {
  return (Array.isArray(insumos) ? insumos : []).slice(0, 500).map((ins: any) => {
    const current = Number(ins.currentStock ?? ins.stock ?? ins.quantity ?? 0) || 0;
    const min = Number(ins.minStock ?? ins.minimumStock ?? 0) || 0;
    const status: "ok" | "low" | "critical" =
      current <= 0 ? "critical" : min > 0 && current <= min ? "low" : "ok";
    return {
      id: String(ins.id || ""),
      name: String(ins.name || ins.nome || "Insumo"),
      category: String(ins.category || ins.categoria || ""),
      unit: String(ins.unit || ins.unidade || "un"),
      currentStock: current,
      minStock: min,
      status,
      updatedAt: toIsoSafe(ins.updatedAt || ins.createdAt),
    };
  });
}
