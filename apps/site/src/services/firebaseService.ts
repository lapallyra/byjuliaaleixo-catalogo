import { auth } from '../lib/firebase';
import {
  buildApiUrl,
  createCustomerPortalDoc,
  createPublicFeedback,
  createPublicSuggestion,
  deleteCustomerPortalDoc,
  fetchPublicCollection,
  fetchPublicDoc,
  logPublicCheckoutFunnel,
  subscribePublicCollection,
  updateCustomerPortalDoc,
} from '@lapallyra/api-client';
import type {
  Product,
  CompanyId,
  Order,
  Customer,
  SiteSettings,
  AppConfig,
  Coupon,
  Campaign,
  Memory,
} from '@lapallyra/contracts';
import {
  pickPublicSiteSettings,
  resolveCheckoutTokenForOrder,
} from '@lapallyra/domain-rules';
import {
  enforceInstitutionalAppConfig,
  OFFICIAL_COMPANY_ID,
  isOfficialOperationRecord,
} from '@lapallyra/brand-tokens';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface DataGatewayErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  shouldThrow: boolean = false
) {
  const msg = error instanceof Error ? error.message : String(error);
  const isQuotaError =
    msg.includes('Quota limit exceeded') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('resource-exhausted') ||
    msg.includes('quota');
  if (isQuotaError) {
    console.warn('Data Gateway Quota Exceeded (graceful fallback):', path);
    if (shouldThrow) {
      throw new Error('Quota Exceeded');
    }
    return;
  }
  if (error instanceof Error && (error.name === 'AbortError' || error.message.toLowerCase().includes('abort'))) {
    console.warn('Request was aborted (normal behavior):', path);
    return;
  }

  const errInfo: DataGatewayErrorInfo = {
    error: msg,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };

  console.error('Data Gateway Error: ', JSON.stringify(errInfo));
  if (shouldThrow) {
    throw new Error(JSON.stringify(errInfo));
  }
}

function sanitize(data: any): any {
  try {
    if (data === undefined) return undefined;
    if (data === null) return null;
    if (Array.isArray(data)) {
      return data.map((item) => sanitize(item)).filter((item) => item !== undefined);
    }
    if (typeof data === 'object') {
      if (data instanceof Date || Object.prototype.toString.call(data) === '[object Date]') {
        return data.toISOString();
      }
      if (Object.prototype.toString.call(data) === '[object Object]') {
        const cleaned: any = {};
        for (const key in data) {
          if (Object.prototype.hasOwnProperty.call(data, key)) {
            const val = sanitize(data[key]);
            if (val !== undefined) cleaned[key] = val;
          }
        }
        return cleaned;
      }
    }
    return data;
  } catch (e) {
    console.error('Sanitize error:', e);
    return data;
  }
}

export const normalizeStatus = (status: any): any => {
  if (!status || typeof status !== 'string') return 'novo pedido';
  switch (status.trim().toLowerCase()) {
    case 'novo':
    case 'novo_pedido':
    case 'novo-pedido':
    case 'novo pedido':
      return 'novo pedido';
    case 'quote':
    case 'orcamento':
    case 'orçamento':
    case 'draft':
      return 'quote';
    case 'pending':
    case 'waiting_payment':
    case 'aguardando_pagamento':
    case 'aguardando pagamento':
      return 'waiting_payment';
    case 'approval':
    case 'aprovacao':
    case 'aprovação':
    case 'aprovacao_arte':
    case 'aprovacao de arte':
    case 'aprovado':
    case 'approved':
      return 'approval';
    case 'waiting_deposit':
    case 'sinal_pendente':
    case 'aguardando_sinal':
    case 'aguardando sinal':
      return 'waiting_deposit';
    case 'waiting_production':
    case 'aguardando_producao':
    case 'aguardando produção':
    case 'aguardando producao':
      return 'waiting_production';
    case 'production':
    case 'em_producao':
    case 'em produção':
    case 'producao':
    case 'produção':
    case 'in_production':
      return 'production';
    case 'assembly':
    case 'montagem':
    case 'em_montagem':
    case 'em montagem':
      return 'assembly';
    case 'conferencing':
    case 'conferencia':
    case 'conferência':
      return 'conferencing';
    case 'ready':
    case 'pronto':
    case 'pronto_entrega':
    case 'pronto para entrega':
    case 'pronto para retirada':
    case 'pronto_retirada':
      return 'ready';
    case 'waiting_delivery_release':
    case 'aguardando_liberacao_entrega':
    case 'aguardando liberação de entrega':
    case 'aguardando liberacao de entrega':
    case 'waiting_remaining':
    case 'aguardando o pagamento restante':
      return 'waiting_delivery_release';
    case 'packaging':
    case 'embalagem':
    case 'em_embalagem':
    case 'em embalagem':
      return 'packaging';
    case 'delivery':
    case 'a_caminho':
    case 'a caminho':
    case 'à caminho':
    case 'enviado':
    case 'em entrega':
    case 'em_entrega':
    case 'shipped':
      return 'delivery';
    case 'delivered':
    case 'entregue':
      return 'delivered';
    case 'finalized':
    case 'finalizado':
      return 'finalized';
    case 'fully_paid':
    case 'concluido':
    case 'concluído':
    case 'paid':
      return 'fully_paid';
    case 'cancelled':
    case 'cancelado':
      return 'cancelled';
    default:
      return status;
  }
};

class PublicCollectionMultiplexer<T> {
  private collectionName: string;
  private maxLimit: number;
  private cache: T[] | null = null;
  private subscribers: Set<(data: T[]) => void> = new Set();
  private unsubscribeStream: (() => void) | null = null;

  constructor(collectionName: string, maxLimit = 500) {
    this.collectionName = collectionName;
    this.maxLimit = maxLimit;
  }

  hasCache(): boolean {
    return this.cache !== null;
  }

  getCache(): T[] {
    return this.cache || [];
  }

  subscribe(
    callback: (data: T[]) => void,
    _companyIdFilter?: string,
    _companyIdField: string = 'companyId'
  ): () => void {
    const filteredCallback = (data: T[]) => {
      callback(data.filter((item: any) => isOfficialOperationRecord(item)));
    };

    this.subscribers.add(filteredCallback);
    if (this.cache !== null) {
      filteredCallback(this.cache);
    }
    if (!this.unsubscribeStream) {
      this.unsubscribeStream = subscribePublicCollection<T>(
        this.collectionName,
        (items) => {
          this.cache = items;
          this.subscribers.forEach((cb) => {
            try {
              cb(items);
            } catch (err) {
              console.error(`[SiteCache] Error notifying subscriber for ${this.collectionName}:`, err);
            }
          });
        },
        {
          limit: this.maxLimit,
          onError: (error) => handleFirestoreError(error, OperationType.LIST, this.collectionName, false),
        }
      );
    }
    return () => {
      this.subscribers.delete(filteredCallback);
    };
  }
}

export const productsMultiplexer = new PublicCollectionMultiplexer<Product>('products', 500);
export const memoriesMultiplexer = new PublicCollectionMultiplexer<Memory>('memories', 300);

export const subscribeToProducts = (callback: (products: Product[]) => void, companyId?: CompanyId) => {
  return productsMultiplexer.subscribe(callback, companyId, 'company');
};

export const getProducts = async (_companyId?: CompanyId): Promise<Product[]> => {
  if (productsMultiplexer.hasCache()) {
    return productsMultiplexer.getCache().filter((p) => isOfficialOperationRecord(p));
  }
  try {
    const items = await fetchPublicCollection<Product>('products', { limit: 500 });
    return items.filter((p) => isOfficialOperationRecord(p));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'products');
    return [];
  }
};

const getCurrentUserIdToken = async (): Promise<string> => {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Autenticação obrigatória para acessar seu cadastro.');
  }
  return user.getIdToken();
};

export const addMemory = async (data: Omit<Memory, 'id'>) => {
  try {
    const token = await getCurrentUserIdToken();
    const res = await createCustomerPortalDoc('memories', sanitize(data), token);
    return res.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'memories');
  }
};

export const updateMemory = async (id: string, data: Partial<Memory>) => {
  try {
    const token = await getCurrentUserIdToken();
    await updateCustomerPortalDoc('memories', id, sanitize(data), token);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `memories/${id}`);
  }
};

export const deleteMemory = async (id: string) => {
  try {
    const token = await getCurrentUserIdToken();
    await deleteCustomerPortalDoc('memories', id, token);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `memories/${id}`);
  }
};

const stripServerReservedCustomerFields = (data: Record<string, any>): Record<string, any> => {
  const copy = { ...data };
  delete copy.totalSpent;
  delete copy.ordersCount;
  delete copy.ticketMedio;
  delete copy.pendingBalance;
  delete copy.authUid;
  delete copy.code;
  delete copy.createdAt;
  return copy;
};

const notifyCustomerProfileUpdated = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('customer-profile-updated'));
  }
};

export const getMyCustomerProfiles = async (): Promise<Customer[]> => {
  const token = await getCurrentUserIdToken();
  const res = await fetch(buildApiUrl('/api/customer/me'), {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  const result = await res.json().catch(() => null);
  if (!res.ok || !result?.success) {
    throw new Error(result?.error || 'Não foi possível carregar seu cadastro.');
  }
  return Array.isArray(result.customers)
    ? (result.customers as Customer[])
    : result.customer
      ? [result.customer as Customer]
      : [];
};

export const registerMyCustomerProfile = async (
  data: Partial<Customer>,
  explicitIdToken?: string
): Promise<Customer> => {
  const token = explicitIdToken || (await getCurrentUserIdToken());
  const payload = stripServerReservedCustomerFields({
    name: data.name,
    phone: data.phone || data.contact,
    contact: data.contact || data.phone,
    cpfCnpj: data.cpfCnpj,
    birthDate: data.birthDate,
    notes: data.notes,
    address: data.address,
    number: data.number,
    complement: data.complement,
    neighborhood: data.neighborhood,
    city: data.city,
    state: data.state,
    zipCode: data.zipCode,
    addresses: data.addresses,
    favoriteProductIds: data.favoriteProductIds,
    personType: data.personType,
  });

  const res = await fetch(buildApiUrl('/api/customer/register'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(sanitize(payload)),
  });
  const result = await res.json().catch(() => null);
  if (!res.ok || !result?.success || !result?.customer) {
    throw new Error(result?.error || 'Não foi possível concluir seu cadastro.');
  }
  notifyCustomerProfileUpdated();
  return result.customer as Customer;
};

export const updateMyCustomerProfile = async (
  customerId: string,
  updates: Partial<Customer>
): Promise<Customer> => {
  const token = await getCurrentUserIdToken();
  const safeUpdates = stripServerReservedCustomerFields(updates as Record<string, any>);
  delete safeUpdates.id;
  delete safeUpdates.email;
  delete safeUpdates.personType;
  delete safeUpdates.legalName;
  delete safeUpdates.tradeName;
  delete safeUpdates.companyId;
  delete safeUpdates.status;
  delete safeUpdates.internalNotes;
  delete safeUpdates.commercialNotes;
  delete safeUpdates.interactions;
  delete safeUpdates.cpf;

  const res = await fetch(buildApiUrl('/api/customer/me'), {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      customerId,
      updates: sanitize(safeUpdates),
    }),
  });
  const result = await res.json().catch(() => null);
  if (!res.ok || !result?.success || !result?.customer) {
    throw new Error(result?.error || 'Não foi possível atualizar seu cadastro.');
  }
  notifyCustomerProfileUpdated();
  return result.customer as Customer;
};

export const syncCustomerFromCheckout = async (_companyId: CompanyId, _data: Partial<Customer>) => {
  return;
};

export const saveCustomer = async (data: Partial<Customer>, _options?: { bypassCpfCheck?: boolean }) => {
  if (data.id) {
    await updateMyCustomerProfile(data.id, data);
    return data.id;
  }
  const created = await registerMyCustomerProfile(data);
  return created.id;
};

export type CheckoutOrderLookupResult =
  | { status: 'found'; order: Order }
  | { status: 'auth_required'; code: string; message?: string }
  | { status: 'not_found' };

export const getCheckoutOrderAuthorized = async (
  code: string,
  options?: { checkoutToken?: string }
): Promise<CheckoutOrderLookupResult> => {
  const rawCode = String(code || '').trim();
  if (!rawCode) return { status: 'not_found' };

  const headers: Record<string, string> = {};
  if (auth.currentUser) {
    try {
      const idToken = await auth.currentUser.getIdToken();
      if (idToken) headers.Authorization = `Bearer ${idToken}`;
    } catch {
      // ignore token error
    }
  }

  const resolvedToken =
    (options?.checkoutToken && options.checkoutToken.trim()) ||
    resolveCheckoutTokenForOrder(rawCode);
  if (resolvedToken) {
    headers['X-Checkout-Token'] = resolvedToken;
  }

  try {
    const res = await fetch(buildApiUrl(`/api/orders/${encodeURIComponent(rawCode)}`), {
      headers,
      cache: 'no-store',
    });
    const json = await res.json().catch(() => null);
    if (res.ok && json?.success && json?.order) {
      const orderData = json.order as any;
      if (orderData.status) orderData.status = normalizeStatus(orderData.status);
      return { status: 'found', order: orderData as Order };
    }
    if (res.status === 401 || res.status === 403 || json?.code === 'CHECKOUT_AUTH_REQUIRED') {
      return {
        status: 'auth_required',
        code: json?.code || 'CHECKOUT_AUTH_REQUIRED',
        message: json?.error,
      };
    }
    return { status: 'not_found' };
  } catch (err) {
    console.warn('getCheckoutOrderAuthorized API error:', err);
    return { status: 'not_found' };
  }
};

const publicSettingsCacheMap = new Map<string, { data: any; expiresAt: number }>();
const publicSettingsInflightMap = new Map<string, Promise<any>>();
let cachedAllPublicSettings: Record<string, SiteSettings> | null = null;
const allPublicSettingsSubscribers = new Set<(settings: Record<string, SiteSettings>) => void>();
let unsubAllPublicSettings: (() => void) | null = null;
let serverPublicSettingsInflight: Promise<Record<string, SiteSettings>> | null = null;
const SETTINGS_TTL_MS = 60_000;

const fetchPublicSettingsFromServer = async (): Promise<Record<string, SiteSettings>> => {
  if (serverPublicSettingsInflight) return serverPublicSettingsInflight;
  serverPublicSettingsInflight = (async () => {
    try {
      const res = await fetch(buildApiUrl('/api/public/settings'));
      if (!res.ok) return {};
      const json = await res.json();
      if (!json?.success || !json?.settings || typeof json.settings !== 'object') return {};
      const sanitizedMap: Record<string, SiteSettings> = {};
      const expiresAt = Date.now() + SETTINGS_TTL_MS;
      for (const [docId, rawVal] of Object.entries(json.settings)) {
        if (!rawVal || typeof rawVal !== 'object') continue;
        const clean = pickPublicSiteSettings(rawVal as Record<string, any>, docId) as SiteSettings;
        sanitizedMap[docId] = clean;
        publicSettingsCacheMap.set(`pub_${docId}`, { data: clean, expiresAt });
      }
      if (Object.keys(sanitizedMap).length > 0) {
        cachedAllPublicSettings = { ...(cachedAllPublicSettings || {}), ...sanitizedMap };
      }
      return sanitizedMap;
    } catch {
      return {};
    } finally {
      serverPublicSettingsInflight = null;
    }
  })();
  return serverPublicSettingsInflight;
};

export const getSiteSettings = async (companyId: CompanyId): Promise<SiteSettings | null> => {
  if (cachedAllPublicSettings && cachedAllPublicSettings[companyId]) {
    return cachedAllPublicSettings[companyId];
  }
  const cacheKey = `pub_${companyId}`;
  const cached = publicSettingsCacheMap.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const inflight = publicSettingsInflightMap.get(cacheKey);
  if (inflight) return inflight;

  const req = (async () => {
    try {
      const serverMap = await fetchPublicSettingsFromServer();
      const serverResult = serverMap[companyId] || null;
      publicSettingsCacheMap.set(cacheKey, { data: serverResult, expiresAt: Date.now() + SETTINGS_TTL_MS });
      return serverResult;
    } finally {
      publicSettingsInflightMap.delete(cacheKey);
    }
  })();

  publicSettingsInflightMap.set(cacheKey, req);
  return req;
};

export const getGlobalSettings = async (): Promise<any> => {
  if (cachedAllPublicSettings && (cachedAllPublicSettings as any)['global']) {
    return (cachedAllPublicSettings as any)['global'];
  }
  const cacheKey = 'pub_global';
  const cached = publicSettingsCacheMap.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const inflight = publicSettingsInflightMap.get(cacheKey);
  if (inflight) return inflight;

  const req = (async () => {
    try {
      const serverMap = await fetchPublicSettingsFromServer();
      const serverResult = serverMap['global'] || null;
      publicSettingsCacheMap.set(cacheKey, { data: serverResult, expiresAt: Date.now() + SETTINGS_TTL_MS });
      return serverResult;
    } finally {
      publicSettingsInflightMap.delete(cacheKey);
    }
  })();

  publicSettingsInflightMap.set(cacheKey, req);
  return req;
};

export const subscribeToAllSettings = (callback: (settings: Record<string, SiteSettings>) => void) => {
  allPublicSettingsSubscribers.add(callback);
  if (cachedAllPublicSettings !== null) {
    callback(cachedAllPublicSettings);
  }
  if (!unsubAllPublicSettings) {
    const notify = (results: Record<string, SiteSettings>) => {
      cachedAllPublicSettings = results;
      allPublicSettingsSubscribers.forEach((cb) => {
        try {
          cb(results);
        } catch (e) {
          console.error('Error notifying public settings subscriber:', e);
        }
      });
    };

    void fetchPublicSettingsFromServer().then((serverMap) => {
      if (Object.keys(serverMap).length > 0) notify(serverMap);
    });

    unsubAllPublicSettings = subscribePublicCollection<Record<string, any>>(
      'public_settings',
      (items) => {
        if (!items.length) return;
        const results: Record<string, SiteSettings> = { ...(cachedAllPublicSettings || {}) };
        for (const item of items) {
          if (!item?.id) continue;
          results[item.id] = pickPublicSiteSettings(item, item.id) as SiteSettings;
        }
        notify(results);
      },
      { limit: 50 }
    );
  }
  return () => {
    allPublicSettingsSubscribers.delete(callback);
  };
};

let cachedAppConfig: AppConfig | null = null;
const appConfigSubscribers = new Set<(config: AppConfig) => void>();
let unsubAppConfig: (() => void) | null = null;

export const subscribeToAppConfig = (callback: (config: AppConfig) => void) => {
  appConfigSubscribers.add(callback);
  if (cachedAppConfig !== null) {
    callback(cachedAppConfig);
  }
  if (!unsubAppConfig) {
    const notify = (rawCfg: AppConfig | null) => {
      const cfg = enforceInstitutionalAppConfig((rawCfg || {}) as AppConfig);
      cachedAppConfig = cfg;
      appConfigSubscribers.forEach((cb) => {
        try {
          cb(cfg);
        } catch (e) {
          console.error('Error notifying appConfig subscriber:', e);
        }
      });
    };

    void fetchPublicDoc<AppConfig>('appConfig', 'main')
      .then((docData) => notify(docData))
      .catch(() => notify({} as AppConfig));

    unsubAppConfig = subscribePublicCollection<AppConfig & { id?: string }>(
      'appConfig',
      (items) => {
        const mainDoc = items.find((i) => i.id === 'main') || items[0] || null;
        notify(mainDoc);
      },
      { limit: 5 }
    );
  }
  return () => {
    appConfigSubscribers.delete(callback);
  };
};

export const saveGiftList = async (list: { code: string; items: Product[]; companyId: string; [key: string]: any }) => {
  try {
    const idToken = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => '') : '';
    const res = await fetch(buildApiUrl('/api/admin/gift-lists'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
      body: JSON.stringify(list),
    });
    const data = await res.json().catch(() => null);
    return Boolean(res.ok && data?.success);
  } catch (error) {
    console.error('Failed to save gift list via API:', error);
    return false;
  }
};

export const updateGiftListItemStatusByCode = async (
  code: string,
  itemId: string,
  status: 'disponivel' | 'reservado' | 'presenteado',
  name?: string
) => {
  try {
    const res = await fetch(buildApiUrl(`/api/public/gift-lists/${encodeURIComponent(code)}/status`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId, status, name }),
    });
    const data = await res.json();
    return data.success === true;
  } catch (error) {
    console.error('Failed to update gift list item status via API:', error);
    return false;
  }
};

export const getGiftList = async (code: string) => {
  try {
    const res = await fetch(buildApiUrl(`/api/public/gift-lists/${encodeURIComponent(code)}`));
    const data = await res.json();
    if (data.success && data.status === 'found') return data.data;
    return null;
  } catch (error) {
    console.error('Failed to get gift list via API:', error);
    return null;
  }
};

export const getGiftListWithStatus = async (
  code: string
): Promise<{ data: any | null; status: 'found' | 'expired' | 'not_found' }> => {
  try {
    const res = await fetch(buildApiUrl(`/api/public/gift-lists/${encodeURIComponent(code)}`));
    const data = await res.json();
    if (data.success) {
      if (data.status === 'expired') return { data: null, status: 'expired' };
      if (data.status === 'found') return { data: data.data, status: 'found' };
    }
    return { data: null, status: 'not_found' };
  } catch (error) {
    console.error('Failed to get gift list with status via API:', error);
    return { data: null, status: 'not_found' };
  }
};

export const addSuggestion = async (_companyId: CompanyId | undefined, message: string) => {
  try {
    await createPublicSuggestion({
      companyId: OFFICIAL_COMPANY_ID,
      message,
      title: message,
      read: false,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'suggestions');
  }
};

export const addFeedback = async (
  name: string,
  text: string,
  stars: number,
  status: 'pending' | 'approved' = 'approved'
) => {
  try {
    await createPublicFeedback({
      name,
      text,
      message: text,
      stars,
      rating: stars,
      status,
      approved: status === 'approved',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'feedbacks');
  }
};

let cachedApprovedFeedbacks: any[] | null = null;
const approvedFeedbackSubscribers = new Set<(feedbacks: any[]) => void>();
let unsubApprovedFeedbacks: (() => void) | null = null;

export const subscribeToApprovedFeedbacks = (callback: (feedbacks: any[]) => void) => {
  approvedFeedbackSubscribers.add(callback);
  if (cachedApprovedFeedbacks !== null) {
    callback(cachedApprovedFeedbacks);
  }
  if (!unsubApprovedFeedbacks) {
    unsubApprovedFeedbacks = subscribePublicCollection<any>(
      'feedbacks',
      (items) => {
        const sorted = [...items].sort((a, b) => {
          const tA = a.createdAt ? Date.parse(String(a.createdAt)) || 0 : 0;
          const tB = b.createdAt ? Date.parse(String(b.createdAt)) || 0 : 0;
          return tB - tA;
        });
        cachedApprovedFeedbacks = sorted;
        approvedFeedbackSubscribers.forEach((cb) => {
          try {
            cb(sorted);
          } catch (e) {
            console.error('Error notifying approved feedbacks subscriber:', e);
          }
        });
      },
      {
        filters: [{ field: 'status', op: '==', value: 'approved' }],
        limit: 100,
        onError: (error) => handleFirestoreError(error, OperationType.GET, 'feedbacks', false),
      }
    );
  }
  return () => {
    approvedFeedbackSubscribers.delete(callback);
  };
};

export const getAddons = async (_companyId?: CompanyId): Promise<any[]> => {
  try {
    const items = await fetchPublicCollection<any>('addons', { limit: 200 });
    return items.filter((item) => isOfficialOperationRecord(item));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'addons', false);
    return [];
  }
};

export const logCheckoutEvent = async (
  stepName: string,
  data: {
    companyId?: string;
    clientName?: string;
    total?: number;
    itemsCount?: number;
    description?: string;
  }
) => {
  await logPublicCheckoutFunnel({
    step: stepName,
    stepName,
    companyId: OFFICIAL_COMPANY_ID,
    itemsCount: data.itemsCount ?? 0,
    cartTotal: data.total ?? 0,
    metadata: sanitize(data),
  });
};

let cachedCampaigns: Campaign[] | null = null;
const campaignSubscribers = new Set<(campaigns: Campaign[]) => void>();
let unsubCampaigns: (() => void) | null = null;

export const subscribeToCampaigns = (
  callback: (campaigns: Campaign[]) => void,
  _companyId?: CompanyId
) => {
  const filteredCallback = (list: Campaign[]) => {
    callback(list.filter((c) => isOfficialOperationRecord(c)));
  };

  campaignSubscribers.add(filteredCallback);
  if (cachedCampaigns !== null) {
    filteredCallback(cachedCampaigns);
  }

  if (!unsubCampaigns) {
    unsubCampaigns = subscribePublicCollection<Campaign>(
      'campaigns',
      (items) => {
        const sorted = [...items].sort((a, b) => (b.priority || 0) - (a.priority || 0));
        cachedCampaigns = sorted;
        campaignSubscribers.forEach((cb) => {
          try {
            cb(sorted);
          } catch (e) {
            console.error('Error notifying campaigns subscriber:', e);
          }
        });
      },
      {
        limit: 100,
        onError: (error) => handleFirestoreError(error, OperationType.LIST, 'campaigns', false),
      }
    );
  }

  return () => {
    campaignSubscribers.delete(filteredCallback);
  };
};

export const getCoupons = async (_companyId?: CompanyId): Promise<Coupon[]> => {
  try {
    const items = await fetchPublicCollection<Coupon>('coupons', { limit: 100 });
    return items.filter((item) => isOfficialOperationRecord(item));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'coupons', false);
    return [];
  }
};
