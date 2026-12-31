import crypto from "node:crypto";
import type { Request, Response } from "express";
import {
  hasPermission,
  type AdminModule,
  type PermissionAction,
} from "@lapallyra/contracts";
import { pickPublicSiteSettings } from "@lapallyra/domain-rules";
import { OFFICIAL_COMPANY_ID, isOfficialOperationRecord } from "@lapallyra/brand-tokens";
import {
  activeDb,
  getActiveDataSourceMode,
  isDataSourceReady,
} from "../repositories/dataSourceContext.js";
import {
  attachSseRealtimeClient,
  publishRealtimeDomainEvent,
} from "../services/realtimeEventBus.js";
import { resolveVerifiedCustomerFromRequest } from "../services/authService.js";
import {
  extractBearerToken,
  requiresVerifiedAdminPin,
  resolveAdminSessionFromToken,
  type AdminSessionPayload,
} from "../middleware/adminSession.js";
import { isSafeFirestoreDocId } from "../config/firebaseAdmin.js";

// ============================================================================
// COLLECTION ALLOWLISTS, RBAC MATRIX & PUBLIC SANITIZATION
// ============================================================================

const PUBLIC_READ_COLLECTIONS = new Set<string>([
  "products",
  "addons",
  "product_categories",
  "product_subcategories",
  "product_types",
  "product_collections",
  "campaigns",
  "product_campaigns",
  "promotional_campaigns",
  "datas_comemorativas",
  "coupons",
  "prizes",
  "reviews",
  "feedbacks",
  "memories",
  "appConfig",
  "public_settings",
  "settings",
]);

const PUBLIC_SETTINGS_DOC_IDS = new Set([
  "global",
  "madrinha",
  "pallyra",
  "guennita",
  "mimada",
  "tuttymimo",
]);

const CUSTOMER_PORTAL_COLLECTIONS = new Set<string>([
  "memories",
  "feedbacks",
  "suggestions",
  "reviews",
  "events",
]);

const ADMIN_COLLECTION_RBAC_MAP: Record<string, AdminModule> = {
  orders: "orders",
  customers: "customers",
  products: "products",
  addons: "addons",
  product_categories: "products",
  product_subcategories: "products",
  product_types: "products",
  product_collections: "collections",
  insumos: "inventory",
  componentes: "components",
  insumo_categories: "inventory",
  insumo_subcategories: "inventory",
  insumo_movements: "inventory",
  componente_movements: "components",
  suppliers: "purchases",
  purchase_orders: "purchases",
  equipamentos: "production",
  productionBatches: "production",
  checklist: "production",
  production_losses_reworks: "losses_reworks",
  finance: "finance",
  monthly_profit_history: "finance",
  order_payments: "finance",
  order_cost_snapshots: "finance",
  payment_settlements: "finance",
  payment_reconciliation_pending: "finance",
  campaigns: "campaigns",
  product_campaigns: "campaigns",
  promotional_campaigns: "promotional_campaigns",
  datas_comemorativas: "commemorative_dates",
  coupons: "coupons",
  prizes: "prizes",
  giftLists: "gift_lists",
  reviews: "feedbacks",
  feedbacks: "feedbacks",
  suggestions: "feedbacks",
  memories: "customers",
  media_folders: "media",
  media_files: "media",
  settings: "settings",
  public_settings: "settings",
  appConfig: "settings",
  crmSettings: "settings",
  admin_users: "users",
  audit_logs: "audit",
  events: "audit",
  system_notifications: "notifications",
  checkout_funnel_logs: "reports",
  sku_counters: "products",
  trackable_links: "trackable_links",
  telegram_logs: "notifications",
  telegram_dedup: "notifications",
  personalization_files: "orders",
  pending_debt_review_alerts: "finance",
  customer_completion_tokens: "customers",
  companies: "settings",
  backups: "backup",
};

const ALLOWED_ADMIN_SUBCOLLECTIONS: Record<string, Set<string>> = {
  orders: new Set(["versions"]),
  trackable_links: new Set(["events", "daily_uniques"]),
};

const SENSITIVE_PRODUCT_KEYS = [
  "estimatedCost",
  "manufacturingCost",
  "profitMargin",
  "costPrice",
  "bom",
  "recipeInsumos",
  "insumos",
  "costSnapshot",
  "internalNotes",
  "legacyRawSnapshot",
];

function serializeValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (val instanceof Date) return val.toISOString();
  if (typeof val === "object" && typeof (val as any).toDate === "function") {
    try {
      return (val as any).toDate().toISOString();
    } catch {
      return null;
    }
  }
  if (Array.isArray(val)) return val.map(serializeValue);
  if (typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) out[k] = serializeValue(v);
    }
    return out;
  }
  return val;
}

function sanitizePublicDocument(
  collectionName: string,
  docId: string,
  raw: Record<string, any>
): Record<string, any> | null {
  const data = serializeValue({ id: docId, ...raw }) as Record<string, any>;

  if (collectionName === "settings" || collectionName === "public_settings") {
    if (!PUBLIC_SETTINGS_DOC_IDS.has(docId)) return null;
    return {
      id: docId,
      ...pickPublicSiteSettings(data, docId),
    };
  }

  if (collectionName === "products") {
    if (data.deleted === true) return null;
    if (!isOfficialOperationRecord(data)) return null;
    const clean = { ...data };
    for (const key of SENSITIVE_PRODUCT_KEYS) {
      delete clean[key];
    }
    if (Array.isArray(clean.variations)) {
      clean.variations = clean.variations.map((v: any) => {
        if (!v || typeof v !== "object") return v;
        const cv = { ...v };
        for (const key of SENSITIVE_PRODUCT_KEYS) delete cv[key];
        return cv;
      });
    }
    return clean;
  }

  if (collectionName === "addons") {
    if (data.deleted === true) return null;
    const clean = { ...data };
    delete clean.estimatedCost;
    delete clean.costPrice;
    delete clean.bom;
    delete clean.recipeInsumos;
    return clean;
  }

  if (collectionName === "coupons") {
    if (data.active === false) return null;
    return {
      id: docId,
      code: data.code,
      discountType: data.discountType,
      discountValue: data.discountValue,
      minPurchase: data.minPurchase ?? data.minOrderValue ?? 0,
      maxUses: data.maxUses ?? null,
      usedCount: data.usedCount ?? 0,
      active: data.active !== false,
      expiresAt: data.expiresAt ?? null,
      companyId: data.companyId ?? OFFICIAL_COMPANY_ID,
    };
  }

  if (collectionName === "reviews" || collectionName === "feedbacks") {
    const isApproved =
      data.status === "approved" || data.approved === true;
    if (!isApproved || data.visible === false) return null;
    return {
      id: docId,
      name: data.name ?? data.customerName ?? "Cliente",
      customerName: data.customerName ?? data.name ?? "Cliente",
      rating: data.rating ?? data.stars ?? 5,
      stars: data.stars ?? data.rating ?? 5,
      text: data.text ?? data.comment ?? data.message ?? "",
      comment: data.comment ?? data.text ?? data.message ?? "",
      productId: data.productId ?? null,
      productName: data.productName ?? null,
      photoUrl: data.photoUrl ?? null,
      status: "approved",
      approved: true,
      createdAt: data.createdAt ?? null,
    };
  }

  if (collectionName === "appConfig") {
    if (docId !== "main") return null;
    const clean = { ...data };
    delete clean.adminPin;
    delete clean.secrets;
    delete clean.internalNotes;
    return clean;
  }

  if (data.deleted === true) return null;
  return data;
}

function parseQueryFilters(req: Request): Array<{ field: string; op: string; value: unknown }> {
  const filters: Array<{ field: string; op: string; value: unknown }> = [];
  const rawFilter = req.query.filters;
  if (typeof rawFilter === "string" && rawFilter.trim()) {
    try {
      const parsed = JSON.parse(rawFilter);
      if (Array.isArray(parsed)) {
        for (const item of parsed.slice(0, 12)) {
          if (
            item &&
            typeof item.field === "string" &&
            typeof item.op === "string" &&
            ["==", "!=", "<", "<=", ">", ">=", "in", "array-contains"].includes(item.op)
          ) {
            filters.push({ field: item.field, op: item.op, value: item.value });
          }
        }
      }
    } catch {
      // ignore malformed filter JSON
    }
  }
  return filters;
}

function parseLimit(raw: unknown, fallback = 500, max = 5000): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

function normalizeIsoMillis(val: unknown): number | null {
  if (!val) return null;
  if (val instanceof Date) return val.getTime();
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "object" && typeof (val as any).toDate === "function") {
    try {
      return (val as any).toDate().getTime();
    } catch {
      return null;
    }
  }
  if (typeof val === "string") {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function requireAdminModuleAccess(
  req: Request,
  res: Response,
  collectionName: string,
  action: PermissionAction
): { session: AdminSessionPayload; module: AdminModule } | null {
  const session = (req as Request & { adminSession?: AdminSessionPayload }).adminSession;
  if (!session) {
    res.status(401).json({
      success: false,
      code: "SESSION_REQUIRED",
      error: "Sessão administrativa obrigatória.",
    });
    return null;
  }

  if (requiresVerifiedAdminPin() && session.pinVerified !== true) {
    res.status(403).json({
      success: false,
      code: "ADMIN_PIN_REQUIRED",
      pinRequired: true,
      error: "Verificação do PIN administrativo obrigatória.",
    });
    return null;
  }

  const mod = ADMIN_COLLECTION_RBAC_MAP[collectionName];
  if (!mod) {
    res.status(404).json({
      success: false,
      code: "UNKNOWN_COLLECTION",
      error: `Coleção '${collectionName}' não autorizada na camada de domínio.`,
    });
    return null;
  }

  if (!hasPermission(session.role, mod, action)) {
    res.status(403).json({
      success: false,
      code: "INSUFFICIENT_ROLE_PERMISSION",
      error: `Papel ${session.role} não possui permissão '${action}' no módulo '${mod}'.`,
      required: { module: mod, action },
    });
    return null;
  }

  return { session, module: mod };
}

function extractSafeDocId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || !isSafeFirestoreDocId(trimmed)) return null;
  return trimmed;
}

// ============================================================================
// CONTROLLER IMPLEMENTATION
// ============================================================================

export const domainDataController = {
  /**
   * GET /api/system/data-source
   * Returns active DATA_SOURCE_MODE and readiness flag (no credentials or URLs exposed).
   */
  getDataSourceHealth: (_req: Request, res: Response): void => {
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      success: true,
      mode: getActiveDataSourceMode(),
      ready: isDataSourceReady(),
    });
  },

  // --------------------------------------------------------------------------
  // PUBLIC STOREFRONT READ & SUBMISSION ENDPOINTS
  // --------------------------------------------------------------------------

  listPublicCollection: async (req: Request, res: Response): Promise<void> => {
    const col = String(req.params.collection || "").trim();
    if (!PUBLIC_READ_COLLECTIONS.has(col)) {
      res.status(403).json({
        success: false,
        code: "PUBLIC_COLLECTION_FORBIDDEN",
        error: "Acesso público não permitido para esta coleção.",
      });
      return;
    }

    if (!isDataSourceReady()) {
      res.status(503).json({ success: false, error: "Fonte de dados temporariamente indisponível." });
      return;
    }

    try {
      let q: any = activeDb.collection(col);
      for (const f of parseQueryFilters(req)) {
        q = q.where(f.field, f.op, f.value);
      }
      if (typeof req.query.orderBy === "string" && req.query.orderBy.trim()) {
        const dir = req.query.orderDir === "desc" ? "desc" : "asc";
        q = q.orderBy(req.query.orderBy.trim(), dir);
      }
      q = q.limit(parseLimit(req.query.limit, 500, 2000));
      const snap = await q.get();

      const items: Record<string, any>[] = [];
      for (const doc of snap.docs) {
        const sanitized = sanitizePublicDocument(col, doc.id, doc.data() || {});
        if (sanitized) items.push(sanitized);
      }

      res.status(200).json({
        success: true,
        collection: col,
        mode: getActiveDataSourceMode(),
        items,
      });
    } catch (error: any) {
      console.error(`[domainDataController.listPublicCollection:${col}]`, error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao consultar catálogo público." });
    }
  },

  getPublicDoc: async (req: Request, res: Response): Promise<void> => {
    const col = String(req.params.collection || "").trim();
    const docId = extractSafeDocId(req.params.id);
    if (!PUBLIC_READ_COLLECTIONS.has(col)) {
      res.status(403).json({ success: false, error: "Acesso público não permitido para esta coleção." });
      return;
    }
    if (!docId) {
      res.status(400).json({ success: false, error: "Identificador inválido." });
      return;
    }

    try {
      const snap = await activeDb.collection(col).doc(docId).get();
      if (!snap.exists) {
        res.status(404).json({ success: false, error: "Registro não encontrado.", item: null });
        return;
      }
      const sanitized = sanitizePublicDocument(col, snap.id, snap.data() || {});
      if (!sanitized) {
        res.status(404).json({ success: false, error: "Registro indisponível.", item: null });
        return;
      }
      res.status(200).json({ success: true, item: sanitized });
    } catch (error: any) {
      console.error(`[domainDataController.getPublicDoc:${col}/${docId}]`, error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao consultar registro público." });
    }
  },

  createPublicFeedback: async (req: Request, res: Response): Promise<void> => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const message = String(body.message || body.comment || body.text || "").trim().slice(0, 2000);
    if (!message) {
      res.status(400).json({ success: false, error: "Informe uma mensagem válida." });
      return;
    }
    try {
      const now = new Date();
      const stars = Math.max(1, Math.min(5, Number(body.rating ?? body.stars) || 5));
      const approved = body.status === "approved" || body.approved === true;
      const payload = {
        companyId: OFFICIAL_COMPANY_ID,
        name: String(body.name || body.customerName || "Visitante").trim().slice(0, 120),
        email: String(body.email || "").trim().toLowerCase().slice(0, 160),
        phone: String(body.phone || "").trim().slice(0, 40),
        rating: stars,
        stars,
        message,
        text: message,
        comment: message,
        productId: typeof body.productId === "string" ? body.productId.slice(0, 120) : null,
        productName: typeof body.productName === "string" ? body.productName.slice(0, 160) : null,
        category: String(body.category || "geral").trim().slice(0, 60),
        status: approved ? "approved" : "pending",
        approved,
        createdAt: now,
        updatedAt: now,
      };
      const targetCol = body.kind === "review" ? "reviews" : "feedbacks";
      const ref = await activeDb.collection(targetCol).add(payload);
      publishRealtimeDomainEvent({ collection: targetCol, action: "create", docId: ref.id });
      res.status(201).json({ success: true, id: ref.id, item: serializeValue({ id: ref.id, ...payload }) });
    } catch (error: any) {
      console.error("[domainDataController.createPublicFeedback]", error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao registrar feedback." });
    }
  },

  createPublicSuggestion: async (req: Request, res: Response): Promise<void> => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const title = String(body.title || body.suggestion || body.message || "").trim().slice(0, 300);
    if (!title) {
      res.status(400).json({ success: false, error: "Informe sua sugestão." });
      return;
    }
    try {
      const now = new Date();
      const payload = {
        companyId: OFFICIAL_COMPANY_ID,
        customerName: String(body.customerName || body.name || "Cliente").trim().slice(0, 120),
        contact: String(body.contact || body.phone || body.email || "").trim().slice(0, 120),
        title,
        description: String(body.description || body.message || "").trim().slice(0, 2000),
        category: String(body.category || "produto").trim().slice(0, 60),
        status: "pendente",
        createdAt: now,
        updatedAt: now,
      };
      const ref = await activeDb.collection("suggestions").add(payload);
      publishRealtimeDomainEvent({ collection: "suggestions", action: "create", docId: ref.id });
      res.status(201).json({ success: true, id: ref.id, item: serializeValue({ id: ref.id, ...payload }) });
    } catch (error: any) {
      console.error("[domainDataController.createPublicSuggestion]", error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao registrar sugestão." });
    }
  },

  logPublicCheckoutFunnel: async (req: Request, res: Response): Promise<void> => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const sessionId = String(body.sessionId || crypto.randomUUID()).trim().slice(0, 120);
    const step = String(body.step || body.event || "unknown").trim().slice(0, 80);
    try {
      const now = new Date();
      const payload = {
        companyId: OFFICIAL_COMPANY_ID,
        sessionId,
        step,
        status: String(body.status || "active").trim().slice(0, 40),
        itemsCount: Math.max(0, Number(body.itemsCount) || 0),
        cartTotal: Math.max(0, Number(body.cartTotal) || 0),
        deliveryType: typeof body.deliveryType === "string" ? body.deliveryType.slice(0, 40) : null,
        paymentMethod: typeof body.paymentMethod === "string" ? body.paymentMethod.slice(0, 40) : null,
        metadata: body.metadata && typeof body.metadata === "object" ? body.metadata : {},
        createdAt: now,
        updatedAt: now,
      };
      const ref = await activeDb.collection("checkout_funnel_logs").add(payload);
      res.status(201).json({ success: true, id: ref.id });
    } catch (error: any) {
      console.error("[domainDataController.logPublicCheckoutFunnel]", error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao registrar evento de funil." });
    }
  },

  // --------------------------------------------------------------------------
  // CUSTOMER PORTAL ENDPOINTS (OWNERSHIP-ISOLATED VIA VERIFIED BEARER TOKEN)
  // --------------------------------------------------------------------------

  listCustomerPortalCollection: async (req: Request, res: Response): Promise<void> => {
    const col = String(req.params.collection || "").trim();
    if (!CUSTOMER_PORTAL_COLLECTIONS.has(col)) {
      res.status(403).json({ success: false, error: "Coleção indisponível no portal do cliente." });
      return;
    }
    const caller = await resolveVerifiedCustomerFromRequest(req);
    if (!caller) {
      res.status(401).json({ success: false, error: "Autenticação do cliente obrigatória." });
      return;
    }
    try {
      const ownerUids = new Set([caller.uid, ...caller.linkedAuthUids]);
      const ownerCustomerIds = new Set(caller.customerIds);
      const snap = await activeDb.collection(col).limit(500).get();
      const items = snap.docs
        .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
        .filter((item: any) => {
          if (item.userId && ownerUids.has(String(item.userId))) return true;
          if (item.uid && ownerUids.has(String(item.uid))) return true;
          if (item.authUid && ownerUids.has(String(item.authUid))) return true;
          if (item.customerId && ownerCustomerIds.has(String(item.customerId))) return true;
          if (item.email && String(item.email).trim().toLowerCase() === caller.email) return true;
          return false;
        })
        .map((item: any) => serializeValue(item));

      res.status(200).json({ success: true, items });
    } catch (error: any) {
      console.error(`[domainDataController.listCustomerPortalCollection:${col}]`, error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao listar dados do cliente." });
    }
  },

  createCustomerPortalDoc: async (req: Request, res: Response): Promise<void> => {
    const col = String(req.params.collection || "").trim();
    if (!CUSTOMER_PORTAL_COLLECTIONS.has(col)) {
      res.status(403).json({ success: false, error: "Coleção indisponível no portal do cliente." });
      return;
    }
    const caller = await resolveVerifiedCustomerFromRequest(req);
    if (!caller) {
      res.status(401).json({ success: false, error: "Autenticação do cliente obrigatória." });
      return;
    }
    const body = req.body && typeof req.body === "object" ? { ...req.body } : {};
    delete body.id;
    const now = new Date();
    const payload = {
      ...body,
      companyId: OFFICIAL_COMPANY_ID,
      userId: caller.uid,
      authUid: caller.uid,
      customerId: caller.primaryCustomerId ?? body.customerId ?? null,
      email: caller.email,
      createdAt: now,
      updatedAt: now,
    };
    try {
      const ref = await activeDb.collection(col).add(payload);
      publishRealtimeDomainEvent({ collection: col, action: "create", docId: ref.id });
      res.status(201).json({ success: true, id: ref.id, item: serializeValue({ id: ref.id, ...payload }) });
    } catch (error: any) {
      console.error(`[domainDataController.createCustomerPortalDoc:${col}]`, error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao salvar registro do cliente." });
    }
  },

  updateCustomerPortalDoc: async (req: Request, res: Response): Promise<void> => {
    const col = String(req.params.collection || "").trim();
    const docId = extractSafeDocId(req.params.id);
    if (!CUSTOMER_PORTAL_COLLECTIONS.has(col) || !docId) {
      res.status(400).json({ success: false, error: "Requisição inválida." });
      return;
    }
    const caller = await resolveVerifiedCustomerFromRequest(req);
    if (!caller) {
      res.status(401).json({ success: false, error: "Autenticação do cliente obrigatória." });
      return;
    }
    try {
      const ref = activeDb.collection(col).doc(docId);
      const snap = await ref.get();
      if (!snap.exists) {
        res.status(404).json({ success: false, error: "Registro não encontrado." });
        return;
      }
      const existing = snap.data() || {};
      const ownerUids = new Set([caller.uid, ...caller.linkedAuthUids]);
      const isOwner =
        ownerUids.has(String(existing.userId || "")) ||
        ownerUids.has(String(existing.authUid || "")) ||
        caller.customerIds.includes(String(existing.customerId || "")) ||
        String(existing.email || "").trim().toLowerCase() === caller.email;
      if (!isOwner) {
        res.status(403).json({ success: false, error: "Acesso negado a registro de outro cliente." });
        return;
      }
      const patch = req.body && typeof req.body === "object" ? { ...req.body } : {};
      delete patch.id;
      delete patch.userId;
      delete patch.authUid;
      delete patch.customerId;
      patch.updatedAt = new Date();
      await ref.update(patch);
      publishRealtimeDomainEvent({ collection: col, action: "update", docId });
      res.status(200).json({ success: true, id: docId, item: serializeValue({ id: docId, ...existing, ...patch }) });
    } catch (error: any) {
      console.error(`[domainDataController.updateCustomerPortalDoc:${col}/${docId}]`, error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao atualizar registro do cliente." });
    }
  },

  deleteCustomerPortalDoc: async (req: Request, res: Response): Promise<void> => {
    const col = String(req.params.collection || "").trim();
    const docId = extractSafeDocId(req.params.id);
    if (!CUSTOMER_PORTAL_COLLECTIONS.has(col) || !docId) {
      res.status(400).json({ success: false, error: "Requisição inválida." });
      return;
    }
    const caller = await resolveVerifiedCustomerFromRequest(req);
    if (!caller) {
      res.status(401).json({ success: false, error: "Autenticação do cliente obrigatória." });
      return;
    }
    try {
      const ref = activeDb.collection(col).doc(docId);
      const snap = await ref.get();
      if (!snap.exists) {
        res.status(404).json({ success: false, error: "Registro não encontrado." });
        return;
      }
      const existing = snap.data() || {};
      const ownerUids = new Set([caller.uid, ...caller.linkedAuthUids]);
      const isOwner =
        ownerUids.has(String(existing.userId || "")) ||
        ownerUids.has(String(existing.authUid || "")) ||
        caller.customerIds.includes(String(existing.customerId || "")) ||
        String(existing.email || "").trim().toLowerCase() === caller.email;
      if (!isOwner) {
        res.status(403).json({ success: false, error: "Acesso negado a registro de outro cliente." });
        return;
      }
      await ref.delete();
      publishRealtimeDomainEvent({ collection: col, action: "delete", docId });
      res.status(200).json({ success: true, id: docId });
    } catch (error: any) {
      console.error(`[domainDataController.deleteCustomerPortalDoc:${col}/${docId}]`, error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao remover registro do cliente." });
    }
  },

  updateCustomerFavorites: async (req: Request, res: Response): Promise<void> => {
    const caller = await resolveVerifiedCustomerFromRequest(req);
    if (!caller) {
      res.status(401).json({ success: false, error: "Autenticação do cliente obrigatória." });
      return;
    }
    const favorites = Array.isArray(req.body?.favorites)
      ? req.body.favorites.map((id: unknown) => String(id || "").trim()).filter(Boolean).slice(0, 200)
      : null;
    if (!favorites) {
      res.status(400).json({ success: false, error: "Lista de favoritos inválida." });
      return;
    }
    try {
      const targetId = caller.primaryCustomerId || caller.uid;
      const ref = activeDb.collection("customers").doc(targetId);
      const snap = await ref.get();
      if (snap.exists) {
        await ref.update({ favorites, updatedAt: new Date() });
      } else {
        await ref.set(
          {
            companyId: OFFICIAL_COMPANY_ID,
            authUid: caller.uid,
            email: caller.email,
            name: caller.displayName || "Cliente",
            favorites,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          { merge: true }
        );
      }
      res.status(200).json({ success: true, favorites });
    } catch (error: any) {
      console.error("[domainDataController.updateCustomerFavorites]", error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao salvar favoritos." });
    }
  },

  saveCustomerCart: async (req: Request, res: Response): Promise<void> => {
    const caller = await resolveVerifiedCustomerFromRequest(req);
    if (!caller) {
      res.status(401).json({ success: false, error: "Autenticação do cliente obrigatória." });
      return;
    }
    const cart = Array.isArray(req.body?.cart) ? req.body.cart.slice(0, 100) : null;
    if (!cart) {
      res.status(400).json({ success: false, error: "Carrinho inválido." });
      return;
    }
    try {
      const targetId = caller.primaryCustomerId || caller.uid;
      const ref = activeDb.collection("customers").doc(targetId);
      const snap = await ref.get();
      if (snap.exists) {
        await ref.update({ savedCart: cart, updatedAt: new Date() });
      } else {
        await ref.set(
          {
            companyId: OFFICIAL_COMPANY_ID,
            authUid: caller.uid,
            email: caller.email,
            name: caller.displayName || "Cliente",
            savedCart: cart,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          { merge: true }
        );
      }
      res.status(200).json({ success: true, cart });
    } catch (error: any) {
      console.error("[domainDataController.saveCustomerCart]", error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao sincronizar carrinho." });
    }
  },

  // --------------------------------------------------------------------------
  // ADMIN ERP DOMAIN CRUD + CONCURRENCY + ATOMIC BATCHES (RBAC PROTECTED)
  // --------------------------------------------------------------------------

  listAdminCollection: async (req: Request, res: Response): Promise<void> => {
    const col = String(req.params.collection || "").trim();
    if (!requireAdminModuleAccess(req, res, col, "read")) return;
    if (!isDataSourceReady()) {
      res.status(503).json({ success: false, error: "Fonte de dados temporariamente indisponível." });
      return;
    }
    try {
      let q: any = activeDb.collection(col);
      for (const f of parseQueryFilters(req)) {
        q = q.where(f.field, f.op, f.value);
      }
      if (typeof req.query.orderBy === "string" && req.query.orderBy.trim()) {
        const dir = req.query.orderDir === "desc" ? "desc" : "asc";
        q = q.orderBy(req.query.orderBy.trim(), dir);
      }
      q = q.limit(parseLimit(req.query.limit, 1500, 10000));
      const snap = await q.get();
      const items = snap.docs.map((d: any) => serializeValue({ id: d.id, ...(d.data() || {}) }));
      res.status(200).json({
        success: true,
        collection: col,
        mode: getActiveDataSourceMode(),
        items,
      });
    } catch (error: any) {
      console.error(`[domainDataController.listAdminCollection:${col}]`, error?.message || error);
      res.status(500).json({ success: false, error: `Erro ao consultar coleção ${col}.` });
    }
  },

  getAdminDoc: async (req: Request, res: Response): Promise<void> => {
    const col = String(req.params.collection || "").trim();
    const docId = extractSafeDocId(req.params.id);
    if (!requireAdminModuleAccess(req, res, col, "read")) return;
    if (!docId) {
      res.status(400).json({ success: false, error: "Identificador inválido." });
      return;
    }
    try {
      const snap = await activeDb.collection(col).doc(docId).get();
      if (!snap.exists) {
        res.status(404).json({ success: false, error: "Registro não encontrado.", item: null });
        return;
      }
      res.status(200).json({
        success: true,
        item: serializeValue({ id: snap.id, ...(snap.data() || {}) }),
      });
    } catch (error: any) {
      console.error(`[domainDataController.getAdminDoc:${col}/${docId}]`, error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao consultar registro." });
    }
  },

  listAdminSubcollection: async (req: Request, res: Response): Promise<void> => {
    const col = String(req.params.collection || "").trim();
    const docId = extractSafeDocId(req.params.id);
    const sub = String(req.params.subcollection || "").trim();
    if (!requireAdminModuleAccess(req, res, col, "read")) return;
    if (!docId || !ALLOWED_ADMIN_SUBCOLLECTIONS[col]?.has(sub)) {
      res.status(400).json({ success: false, error: "Subcoleção não permitida." });
      return;
    }
    try {
      let q: any = activeDb.collection(col).doc(docId).collection(sub);
      if (typeof req.query.orderBy === "string" && req.query.orderBy.trim()) {
        const dir = req.query.orderDir === "desc" ? "desc" : "asc";
        q = q.orderBy(req.query.orderBy.trim(), dir);
      }
      q = q.limit(parseLimit(req.query.limit, 200, 1000));
      const snap = await q.get();
      const items = snap.docs.map((d: any) => serializeValue({ id: d.id, ...(d.data() || {}) }));
      res.status(200).json({ success: true, items });
    } catch (error: any) {
      console.error(`[domainDataController.listAdminSubcollection:${col}/${docId}/${sub}]`, error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao listar subcoleção." });
    }
  },

  createAdminDoc: async (req: Request, res: Response): Promise<void> => {
    const col = String(req.params.collection || "").trim();
    const access = requireAdminModuleAccess(req, res, col, "create");
    if (!access) return;

    const rawBody = req.body && typeof req.body === "object" ? req.body : {};
    const requestedId = extractSafeDocId(rawBody.id);
    const data =
      rawBody.data && typeof rawBody.data === "object"
        ? { ...rawBody.data }
        : { ...rawBody };
    delete data.id;
    delete data.merge;

    const now = new Date();
    const payload = {
      companyId: data.companyId || OFFICIAL_COMPANY_ID,
      ...data,
      createdAt: data.createdAt || now,
      updatedAt: now,
    };

    try {
      let docId: string;
      if (requestedId) {
        const ref = activeDb.collection(col).doc(requestedId);
        await ref.set(payload, { merge: Boolean(rawBody.merge) });
        docId = requestedId;
      } else {
        const ref = await activeDb.collection(col).add(payload);
        docId = ref.id;
      }
      publishRealtimeDomainEvent({ collection: col, action: "create", docId });
      res.status(201).json({
        success: true,
        id: docId,
        item: serializeValue({ id: docId, ...payload }),
      });
    } catch (error: any) {
      console.error(`[domainDataController.createAdminDoc:${col}]`, error?.message || error);
      res.status(500).json({ success: false, error: `Erro ao criar registro em ${col}.` });
    }
  },

  updateAdminDoc: async (req: Request, res: Response): Promise<void> => {
    const col = String(req.params.collection || "").trim();
    const docId = extractSafeDocId(req.params.id);
    const access = requireAdminModuleAccess(req, res, col, "update");
    if (!access) return;
    if (!docId) {
      res.status(400).json({ success: false, error: "Identificador inválido." });
      return;
    }

    const rawBody = req.body && typeof req.body === "object" ? req.body : {};
    const expectedUpdatedAt = rawBody.expectedUpdatedAt ?? null;
    const expectedVersion =
      typeof rawBody.expectedVersion === "number" ? rawBody.expectedVersion : null;
    const merge = rawBody.merge !== false;
    const data =
      rawBody.data && typeof rawBody.data === "object"
        ? { ...rawBody.data }
        : { ...rawBody };
    delete data.id;
    delete data.expectedUpdatedAt;
    delete data.expectedVersion;
    delete data.merge;

    try {
      const ref = activeDb.collection(col).doc(docId);
      const result = await activeDb.runTransaction(async (tx: any) => {
        const snap = await tx.get(ref);
        const existing = snap.exists ? snap.data() || {} : null;

        if (existing && expectedUpdatedAt !== null) {
          const currentMs = normalizeIsoMillis(existing.updatedAt);
          const expectedMs = normalizeIsoMillis(expectedUpdatedAt);
          if (currentMs !== null && expectedMs !== null && Math.abs(currentMs - expectedMs) > 500) {
            const err = new Error(
              "Conflito de concorrência: o registro foi alterado por outro usuário."
            ) as Error & { code?: string; current?: any };
            err.code = "CONCURRENCY_CONFLICT";
            err.current = existing;
            throw err;
          }
        }

        if (existing && expectedVersion !== null) {
          const currentVersion = Number(existing.currentVersion ?? existing.version ?? 1);
          if (currentVersion !== expectedVersion) {
            const err = new Error(
              "Conflito de versão: recarregue o registro antes de salvar."
            ) as Error & { code?: string; current?: any };
            err.code = "CONCURRENCY_CONFLICT";
            err.current = existing;
            throw err;
          }
        }

        const now = new Date();
        const patch = {
          ...data,
          updatedAt: now,
        };

        if (!snap.exists) {
          const fullDoc = {
            companyId: data.companyId || OFFICIAL_COMPANY_ID,
            createdAt: now,
            ...patch,
          };
          tx.set(ref, fullDoc, { merge: true });
          return { id: docId, ...fullDoc };
        }

        if (merge) {
          tx.set(ref, patch, { merge: true });
          return { id: docId, ...existing, ...patch };
        }

        tx.set(ref, { companyId: existing.companyId || OFFICIAL_COMPANY_ID, ...patch }, { merge: false });
        return { id: docId, ...patch };
      });

      publishRealtimeDomainEvent({ collection: col, action: "update", docId });
      res.status(200).json({
        success: true,
        id: docId,
        item: serializeValue(result),
      });
    } catch (error: any) {
      if (error?.code === "CONCURRENCY_CONFLICT") {
        res.status(409).json({
          success: false,
          code: "CONCURRENCY_CONFLICT",
          error: error.message,
          current: serializeValue(error.current),
        });
        return;
      }
      console.error(`[domainDataController.updateAdminDoc:${col}/${docId}]`, error?.message || error);
      res.status(500).json({ success: false, error: `Erro ao atualizar registro em ${col}.` });
    }
  },

  deleteAdminDoc: async (req: Request, res: Response): Promise<void> => {
    const col = String(req.params.collection || "").trim();
    const docId = extractSafeDocId(req.params.id);
    if (!requireAdminModuleAccess(req, res, col, "soft_delete")) return;
    if (!docId) {
      res.status(400).json({ success: false, error: "Identificador inválido." });
      return;
    }

    try {
      await activeDb.collection(col).doc(docId).delete();
      publishRealtimeDomainEvent({ collection: col, action: "delete", docId });
      res.status(200).json({ success: true, id: docId });
    } catch (error: any) {
      console.error(`[domainDataController.deleteAdminDoc:${col}/${docId}]`, error?.message || error);
      res.status(500).json({ success: false, error: `Erro ao remover registro em ${col}.` });
    }
  },

  executeAdminBatch: async (req: Request, res: Response): Promise<void> => {
    const session = (req as Request & { adminSession?: AdminSessionPayload }).adminSession;
    if (!session) {
      res.status(401).json({ success: false, error: "Sessão administrativa obrigatória." });
      return;
    }
    if (requiresVerifiedAdminPin() && session.pinVerified !== true) {
      res.status(403).json({
        success: false,
        code: "ADMIN_PIN_REQUIRED",
        pinRequired: true,
        error: "Verificação do PIN administrativo obrigatória.",
      });
      return;
    }

    const operations = Array.isArray(req.body?.operations) ? req.body.operations : null;
    if (!operations || operations.length === 0 || operations.length > 400) {
      res.status(400).json({
        success: false,
        error: "Informe entre 1 e 400 operações válidas no lote.",
      });
      return;
    }

    // Validate RBAC for every operation before mutating
    for (const op of operations) {
      const col = String(op?.collection || "").trim();
      const kind = String(op?.op || "").trim();
      const mod = ADMIN_COLLECTION_RBAC_MAP[col];
      if (!mod) {
        res.status(404).json({ success: false, error: `Coleção '${col}' não permitida.` });
        return;
      }
      const action: PermissionAction =
        kind === "delete" ? "soft_delete" : kind === "create" ? "create" : "update";
      if (!hasPermission(session.role, mod, action)) {
        res.status(403).json({
          success: false,
          code: "INSUFFICIENT_ROLE_PERMISSION",
          error: `Sem permissão '${action}' no módulo '${mod}'.`,
        });
        return;
      }
    }

    try {
      const batch = activeDb.batch();
      const now = new Date();
      const touched: Array<{ collection: string; action: "create" | "update" | "delete"; docId: string }> = [];

      for (const op of operations) {
        const col = String(op.collection).trim();
        const kind = String(op.op).trim();
        const docId = extractSafeDocId(op.id) || activeDb.collection(col).doc().id;
        const ref = activeDb.collection(col).doc(docId);

        if (kind === "delete") {
          batch.delete(ref);
          touched.push({ collection: col, action: "delete", docId });
        } else if (kind === "update") {
          const payload = { ...(op.data || {}), updatedAt: now };
          delete payload.id;
          batch.set(ref, payload, { merge: true });
          touched.push({ collection: col, action: "update", docId });
        } else {
          const payload = {
            companyId: OFFICIAL_COMPANY_ID,
            ...(op.data || {}),
            createdAt: op.data?.createdAt || now,
            updatedAt: now,
          };
          delete payload.id;
          batch.set(ref, payload, { merge: Boolean(op.merge) });
          touched.push({ collection: col, action: "create", docId });
        }
      }

      await batch.commit();
      for (const t of touched) {
        publishRealtimeDomainEvent(t);
      }

      res.status(200).json({
        success: true,
        count: touched.length,
        results: touched,
      });
    } catch (error: any) {
      console.error("[domainDataController.executeAdminBatch]", error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao executar lote transacional." });
    }
  },

  // --------------------------------------------------------------------------
  // REALTIME SSE STREAMS (REPLACES FIRESTORE onSnapshot IN BOTH MODES)
  // --------------------------------------------------------------------------

  streamPublicRealtime: (req: Request, res: Response): void => {
    const rawCols = typeof req.query.collections === "string" ? req.query.collections : "";
    const cols = rawCols
      .split(",")
      .map((s) => s.trim())
      .filter((c) => PUBLIC_READ_COLLECTIONS.has(c));
    const allowed = new Set<string>(
      cols.length > 0 ? cols : ["products", "campaigns", "public_settings"]
    );
    const cleanup = attachSseRealtimeClient({ res, allowedCollections: allowed });
    req.on("close", cleanup);
  },

  streamAdminRealtime: async (req: Request, res: Response): Promise<void> => {
    const token =
      extractBearerToken(req) ||
      (typeof req.query.token === "string" ? req.query.token.trim() : "");
    if (!token) {
      res.status(401).json({ success: false, error: "Token administrativo ausente." });
      return;
    }
    const resolved = await resolveAdminSessionFromToken(token);
    if (resolved.ok === false) {
      res.status(resolved.statusCode).json({ success: false, error: resolved.error });
      return;
    }
    if (requiresVerifiedAdminPin() && resolved.session.pinVerified !== true) {
      res.status(403).json({ success: false, code: "ADMIN_PIN_REQUIRED", error: "PIN obrigatório." });
      return;
    }
    const rawCols = typeof req.query.collections === "string" ? req.query.collections : "";
    const cols = rawCols
      .split(",")
      .map((s) => s.trim())
      .filter((c) => {
        const mod = ADMIN_COLLECTION_RBAC_MAP[c];
        return Boolean(mod && hasPermission(resolved.session.role, mod, "read"));
      });
    const cleanup = attachSseRealtimeClient({ res, allowedCollections: new Set(cols) });
    req.on("close", cleanup);
  },
};
