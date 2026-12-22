import { 
  collection, 
  getDocs, 
  doc, 
  getDoc,
  setDoc, 
  query, 
  where, 
  onSnapshot,
  Timestamp,
  serverTimestamp,
  addDoc,
  updateDoc,
  deleteDoc,
  orderBy,
  limit,
  runTransaction,
  writeBatch,
  and,
  or,
  deleteField
} from 'firebase/firestore';
import { db, auth } from '../lib/firebase';
import { formatCurrency } from '../lib/currencyUtils';
import { formatOrderDateBR } from '../lib/dateUtils';
import { sendTelegramNotification } from './telegramService';
import { createAuditLog } from './auditService';
import { getAdminAuthHeaders } from '../utils/adminAuthHeader';
import { Product, SaleNotification, CheckoutData, CompanyId, Order, CartItem, Insumo, Customer, FinanceEntry, SiteSettings, AppConfig, Coupon, ProductionBatch, AuditActionType, AuditLog, Campaign, OrderTimelineEvent, CrmSettings, Memory } from '../types';
import { eventBus } from './eventBus';
import { normalizeCustomerAddresses, syncAddressesToLegacy } from '../lib/addressUtils';
import { normalizePhone, isOrderFromCustomer } from '../utils/customerUtils';
import { getCurrentAdminDisplayName, resolveActorDisplayName } from '../utils/actorDisplay';
import { matchesAtelierScope } from './atelierScopePolicy';
import {
  isForbiddenSecretSettingKey,
  pickPublicSiteSettings,
  redactSettingsSecrets,
  stripSecretSettings,
} from '../utils/settingsSecurity';
import {
  HISTORICAL_COMPANY_IDS,
  OFFICIAL_COMPANY_ID,
  isOfficialOperationRecord,
  preserveOrDefaultCompanyId,
} from '../config/company';
import {
  buildRemainingPaymentUrl,
  CLEARED_MP_PREFERENCE_FIELDS,
  computeOrderFinancials,
  generateRemainingPaymentSlug,
  resolveOrderPaidAmount,
  resolveOrderRemainingAmount,
  resolveOrderStatusLabelPT,
  resolvePaymentMethodLabelPT,
  shouldInvalidatePendingMpPreference,
} from '../utils/orderRules';
import { evaluatePickupDate } from '../utils/pickupScheduling';
import {
  appendOrderChangeHistory,
  computeOrderChangeEntries,
  createInitialOrderChangeEntry,
} from '../utils/orderChangeHistory';
import {
  formatSkuCode,
  getInsumoSkuPrefix,
  parseMaxSkuSequence,
} from '../utils/insumoPricing';
import {
  buildStockAddonPayloadFromInsumo,
  computeOrderItemTotals,
  getStockAddonDocId,
} from '../utils/addons';
import {
  getProductMinPurchaseQty,
  getWholesalePersonalizationConfig,
  normalizePersonalizationList,
  resolveProductUnitPriceForQty,
  validateItemPersonalizationList,
} from '../utils/wholesalePricing';
import {
  isServiceProduct,
  normalizeServicePersonalizationGroups,
  resolveServiceItemPricing,
} from '../utils/serviceOrders';

const syncStockAddonDocClient = async (
  insumoId: string,
  insumoData: Record<string, any> | null,
  options?: { forceDeactivate?: boolean }
) => {
  try {
    const addonRef = doc(db, 'addons', getStockAddonDocId(insumoId));
    const existingSnap = await getDoc(addonRef);
    const existingData = existingSnap.exists() ? (existingSnap.data() as Record<string, any>) : null;

    if (options?.forceDeactivate || !insumoData) {
      if (existingSnap.exists()) {
        await updateDoc(addonRef, {
          active: false,
          updatedAt: serverTimestamp(),
        });
      }
      return;
    }

    const wantsAddon =
      insumoData.availableAsAddon === true &&
      Number(insumoData.addonSalePrice) > 0;

    if (!wantsAddon && !existingSnap.exists()) return;

    const payload = sanitize(
      buildStockAddonPayloadFromInsumo({ ...insumoData, id: insumoId } as any, existingData)
    );

    if (existingSnap.exists()) {
      await setDoc(addonRef, { ...payload, updatedAt: serverTimestamp() }, { merge: true });
    } else {
      await setDoc(addonRef, { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    }
  } catch (err) {
    console.error('[syncStockAddonDocClient] Error:', err);
  }
};

// --- Smart Cache & Subscription Multiplexing Layer ---
const getTimestampMillis = (ts: any): number => {
  if (!ts) return 0;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.toDate === 'function') return ts.toDate().getTime();
  if (ts.seconds !== undefined) return ts.seconds * 1000 + (ts.nanoseconds || 0) / 1000000;
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'string' || typeof ts === 'number') {
    const d = new Date(ts);
    return isNaN(d.getTime()) ? 0 : d.getTime();
  }
  return 0;
};

class FirestoreMultiplexer<T> {
  private collectionName: string;
  private queryFn: () => any;
  private fallbackQueryFn?: () => any;
  private cache: T[] | null = null;
  private subscribers: Set<(data: T[]) => void> = new Set();
  private unsubscribeFromFirestore: (() => void) | null = null;
  private isPreloading: boolean = false;

  constructor(collectionName: string, queryFn: () => any, fallbackQueryFn?: () => any) {
    this.collectionName = collectionName;
    this.queryFn = queryFn;
    this.fallbackQueryFn = fallbackQueryFn;
  }

  hasCache(): boolean {
    return this.cache !== null;
  }

  getCache(): T[] {
    return this.cache || [];
  }

  subscribe(callback: (data: T[]) => void, _companyIdFilter?: string, _companyIdField: string = 'companyId'): () => void {
    const filteredCallback = (data: T[]) => {
      callback(data.filter((item: any) => isOfficialOperationRecord(item)));
    };

    this.subscribers.add(filteredCallback);

    // If cache already exists, return it IMMEDIATELY synchronously (zero frame layout delay)
    if (this.cache !== null) {
      filteredCallback(this.cache);
    }

    if (!this.unsubscribeFromFirestore) {
      this.startFirestoreListener();
    }

    return () => {
      this.subscribers.delete(filteredCallback);
    };
  }

  preload() {
    if (this.cache === null && !this.isPreloading && !this.unsubscribeFromFirestore) {
      this.isPreloading = true;
      this.startFirestoreListener();
    }
  }

  private notifyAll() {
    if (this.cache) {
      this.subscribers.forEach(cb => {
        try {
          cb(this.cache!);
        } catch (e) {
          console.error(`[Cache] Error notifying subscriber for ${this.collectionName}:`, e);
        }
      });
    }
  }

  private detectAndTriggerEvents(oldCache: T[], newCache: T[]) {
    try {
      if (this.collectionName === 'orders') {
        const oldMap = new Map(oldCache.map((x: any) => [x.id, x]));
        newCache.forEach((newItem: any) => {
          const oldItem = oldMap.get(newItem.id);
          if (!oldItem) {
            eventBus.emit('ORDER_CREATED', { order: newItem });
          } else {
            const statusChanged = oldItem.status !== newItem.status;
            const oldPaid = oldItem.status === 'paid' || oldItem.status === 'fully_paid' || oldItem.paymentStatus === 'paid';
            const newPaid = newItem.status === 'paid' || newItem.status === 'fully_paid' || newItem.paymentStatus === 'paid';
            
            if (newPaid && !oldPaid) {
              eventBus.emit('ORDER_PAID', { order: newItem });
            } else if (newItem.status === 'cancelled' && oldItem.status !== 'cancelled') {
              eventBus.emit('ORDER_CANCELLED', { order: newItem });
            } else if (statusChanged) {
              eventBus.emit('ORDER_UPDATED', { order: newItem, changes: ['status'] });
            }
          }
        });
      } else if (this.collectionName === 'products') {
        const oldMap = new Map(oldCache.map((x: any) => [x.id, x]));
        newCache.forEach((newItem: any) => {
          const oldItem = oldMap.get(newItem.id);
          if (!oldItem) {
            eventBus.emit('PRODUCT_CREATED', { product: newItem });
          } else {
            const oldStock = oldItem.stock ?? 0;
            const newStock = newItem.stock ?? 0;
            if (newStock !== oldStock) {
              eventBus.emit('STOCK_UPDATED', { product: newItem, oldStock, newStock });
              if (newStock <= 5 && oldStock > 5) {
                eventBus.emit('STOCK_LOW', { product: newItem, currentStock: newStock });
              }
            }
          }
        });
      } else if (this.collectionName === 'customers') {
        const oldMap = new Map(oldCache.map((x: any) => [x.id, x]));
        newCache.forEach((newItem: any) => {
          const oldItem = oldMap.get(newItem.id);
          if (!oldItem) {
            eventBus.emit('CLIENT_CREATED', { customer: newItem });
          }
        });
      }
    } catch (e) {
      console.error(`[Cache] Error detecting events for ${this.collectionName}:`, e);
    }
  }

  private startFirestoreListener() {
    console.log(`[Cache] Init multiplexed real-time listener: ${this.collectionName}`);
    let q;
    try {
      q = this.queryFn();
    } catch (e) {
      console.warn(`[Cache] Query builder failed for ${this.collectionName}, using fallback`, e);
      q = this.fallbackQueryFn ? this.fallbackQueryFn() : collection(db, this.collectionName);
    }

    let tempUnsubscribe: (() => void) | null = null;

    const successCallback = (snapshot: any) => {
      this.isPreloading = false;
      const data = snapshot.docs.map((doc: any) => {
        const docData = doc.data() as any;
        if (this.collectionName === 'orders' && docData.status) {
          docData.status = normalizeStatus(docData.status);
        }
        return { id: doc.id, ...docData } as any;
      });
      
      if (this.collectionName === 'orders') {
        data.sort((a: any, b: any) => {
          const timeA = getTimestampMillis(a.createdAt);
          const timeB = getTimestampMillis(b.createdAt);
          return timeB - timeA;
        });
      }
      
      const oldCache = this.cache;
      this.cache = data;
      this.notifyAll();

      if (oldCache !== null) {
        this.detectAndTriggerEvents(oldCache, data);
      }
    };

    const errorCallback = (error: any) => {
      console.warn(`[Cache] Listener failed on ${this.collectionName}`, error);
      const errCode = String(error?.code || '');
      const errMsg = String(error?.message || '');
      const isNonRetryable =
        errCode === 'resource-exhausted' ||
        errCode === 'permission-denied' ||
        errMsg.includes('Quota') ||
        errMsg.includes('permission');

      const activeUnsubscribe = tempUnsubscribe || this.unsubscribeFromFirestore;
      if (this.fallbackQueryFn && !isNonRetryable) {
        if (activeUnsubscribe && typeof activeUnsubscribe === 'function') {
          activeUnsubscribe();
        }
        
        try {
          const fallbackQ = this.fallbackQueryFn();
          this.unsubscribeFromFirestore = onSnapshot(fallbackQ, (fallbackSnap) => {
            this.isPreloading = false;
            const data = fallbackSnap.docs.map(doc => {
              const docData = doc.data() as any;
              if (this.collectionName === 'orders' && docData.status) {
                docData.status = normalizeStatus(docData.status);
              }
              return { id: doc.id, ...docData } as any;
            });
            
            if (this.collectionName === 'orders') {
              data.sort((a: any, b: any) => {
                const timeA = getTimestampMillis(a.createdAt);
                const timeB = getTimestampMillis(b.createdAt);
                return timeB - timeA;
              });
            }
            
            const oldCache = this.cache;
            this.cache = data;
            this.notifyAll();

            if (oldCache !== null) {
              this.detectAndTriggerEvents(oldCache, data);
            }
          }, (fallbackError) => {
            this.isPreloading = false;
            handleFirestoreError(fallbackError, OperationType.LIST, this.collectionName, false);
          });
        } catch (fbErr) {
          this.isPreloading = false;
          handleFirestoreError(fbErr, OperationType.LIST, this.collectionName, false);
        }
      } else {
        this.isPreloading = false;
        handleFirestoreError(error, OperationType.LIST, this.collectionName, false);
      }
    };

    tempUnsubscribe = onSnapshot(q, successCallback, errorCallback);
    this.unsubscribeFromFirestore = tempUnsubscribe;
  }
}

export const productsMultiplexer = new FirestoreMultiplexer<Product>(
  'products',
  () => query(collection(db, 'products'), limit(500))
);

export const salesMultiplexer = new FirestoreMultiplexer<Order>(
  'orders',
  () => query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(500)),
  () => query(collection(db, 'orders'), limit(500))
);

export const customersMultiplexer = new FirestoreMultiplexer<Customer>(
  'customers',
  () => query(collection(db, 'customers'), limit(500))
);

export const memoriesMultiplexer = new FirestoreMultiplexer<Memory>(
  'memories',
  () => query(collection(db, 'memories'), limit(300))
);

export const preloadAdminData = () => {
  console.log('[Cache] Preloading administrative cache data...');
  productsMultiplexer.preload();
  if (!auth.currentUser) return;
  salesMultiplexer.preload();
  customersMultiplexer.preload();
  memoriesMultiplexer.preload();
};
// ---------------------------------------------------

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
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
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null, shouldThrow: boolean = false) {
  const msg = error instanceof Error ? error.message : String(error);
  const isQuotaError = msg.includes("Quota limit exceeded") || msg.includes("RESOURCE_EXHAUSTED") || msg.includes("resource-exhausted") || msg.includes("quota");
  if (isQuotaError) {
    console.warn("Firestore Quota Exceeded (graceful fallback):", path);
    if (shouldThrow) {
      throw new Error("Firestore Quota Exceeded");
    }
    return;
  }
  // Ignore abort errors from the browser/SDK
  if (error instanceof Error && (error.name === 'AbortError' || error.message.toLowerCase().includes('abort'))) {
    console.warn('Firestore request was aborted (normal behavior):', path);
    return;
  }

  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  }
  
  console.error('Firestore Error: ', JSON.stringify(errInfo));

  if (shouldThrow) {
    throw new Error(JSON.stringify(errInfo));
  }
}

/**
 * Recursively removes all undefined values from an object or array.
 * Useful for cleaning data before sending to Firestore.
 */
function sanitize(data: any): any {
  try {
    if (data === undefined) return undefined;
    if (data === null) return null;

    if (Array.isArray(data)) {
      return data
        .map((item) => sanitize(item))
        .filter((item) => item !== undefined);
    }

    if (typeof data === 'object') {
      // Keep Dates
      if (data instanceof Date || Object.prototype.toString.call(data) === '[object Date]') {
        return data;
      }
      
      // Handle Firestore types (Timestamp, FieldValue) safely
      // We check for common properties as constructor names might change or be mangled
      if (
        data.constructor?.name === 'Timestamp' || 
        data.constructor?.name === 'FieldValueImpl' ||
        data.constructor?.name === 'FieldValue' ||
        (typeof data.seconds === 'number' && typeof data.nanoseconds === 'number') ||
        (typeof data.toMillis === 'function')
      ) {
        return data;
      }

      // Only recurse into plain objects
      if (Object.prototype.toString.call(data) === '[object Object]') {
        const cleaned: any = {};
        let hasProps = false;
        for (const key in data) {
          if (Object.prototype.hasOwnProperty.call(data, key)) {
            const val = sanitize(data[key]);
            if (val !== undefined) {
              cleaned[key] = val;
              hasProps = true;
            }
          }
        }
        return hasProps ? cleaned : {};
      }
    }

    return data;
  } catch (e) {
    console.error('Sanitize error:', e);
    return data;
  }
}

export const getProducts = async (_companyId?: CompanyId): Promise<Product[]> => {
  if (productsMultiplexer.hasCache()) {
    return productsMultiplexer.getCache().filter((p) => isOfficialOperationRecord(p));
  }
  const path = 'products';
  try {
    const snapshot = await getDocs(collection(db, path));
    return snapshot.docs
      .map(doc => ({ id: doc.id, ...doc.data() } as Product))
      .filter((p) => isOfficialOperationRecord(p));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return [];
  }
};

const VALID_PRODUCT_COMPANIES: CompanyId[] = [...HISTORICAL_COMPANY_IDS];

const normalizeProductCompany = (rawCompany?: string): CompanyId => {
  if (rawCompany && VALID_PRODUCT_COMPANIES.includes(rawCompany as CompanyId)) {
    return rawCompany as CompanyId;
  }
  return OFFICIAL_COMPANY_ID;
};

const parseJsonSafe = async (res: Response): Promise<any> => {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const shouldFallbackToClientFirestore = (status?: number, errorMessage?: string): boolean => {
  if (status === undefined || status >= 500 || status === 401 || status === 403) {
    return true;
  }
  if (!errorMessage) return false;
  return /default credentials|credential|could not load|PERMISSION_DENIED|UNAUTHENTICATED|Failed to fetch|NetworkError|Unexpected token/i.test(
    errorMessage
  );
};

const buildLegacyProductCompliancePatch = (existingData: Record<string, any> | undefined, incomingPatch: Record<string, any>) => {
  const patch: Record<string, any> = {};
  const mergedCompany = incomingPatch.company || existingData?.company || incomingPatch.companyId || existingData?.companyId;
  if (!existingData?.company || !VALID_PRODUCT_COMPANIES.includes(existingData.company)) {
    patch.company = normalizeProductCompany(mergedCompany);
  }
  const mergedName = incomingPatch.product_name ?? existingData?.product_name;
  if (typeof mergedName !== 'string' || mergedName.trim().length === 0) {
    patch.product_name = 'Produto sem nome';
  }
  const rawPrice = incomingPatch.retail_price ?? existingData?.retail_price ?? incomingPatch.current_price ?? existingData?.current_price;
  const numericPrice = Number(rawPrice);
  if (typeof existingData?.retail_price !== 'number' || !Number.isFinite(existingData.retail_price) || existingData.retail_price < 0) {
    patch.retail_price = Number.isFinite(numericPrice) && numericPrice >= 0 ? numericPrice : 0;
  }
  return patch;
};

export const addProduct = async (productData: Product) => {
  const normalizedPayload: Product = {
    ...productData,
    company: normalizeProductCompany(productData.company || (productData as any).companyId || OFFICIAL_COMPANY_ID),
    companyId: normalizeProductCompany((productData as any).companyId || productData.company || OFFICIAL_COMPANY_ID),
  };
  let apiError: Error | null = null;
  let apiStatus: number | undefined;

  try {
    const res = await fetch('/api/products', {
      method: 'POST',
      headers: await getAdminAuthHeaders(true),
      body: JSON.stringify(normalizedPayload)
    });
    apiStatus = res.status;
    const result = await parseJsonSafe(res);
    if (res.ok && result?.success) {
      return result.id;
    }
    apiError = new Error(result?.error || `Erro ao adicionar produto via API (HTTP ${res.status}).`);
  } catch (error: any) {
    apiError = error instanceof Error ? error : new Error(String(error));
  }

  if (!shouldFallbackToClientFirestore(apiStatus, apiError?.message) || !auth.currentUser) {
    console.error("Error in addProduct:", apiError);
    throw apiError;
  }

  try {
    console.warn("[addProduct] API indisponível/sem credenciais Admin. Salvando diretamente via Firestore autenticado.");
    const { id, ...data } = productData as any;
    const companyVal = normalizeProductCompany(productData.company || (productData as any).companyId);
    const rawName = String(productData.product_name || 'Novo Produto').trim();
    const safeName = rawName.length > 0 ? rawName.slice(0, 200) : 'Novo Produto';
    const rawRetailPrice = Number(productData.retail_price ?? productData.current_price ?? 0);
    const safeRetailPrice = Number.isFinite(rawRetailPrice) && rawRetailPrice >= 0 ? rawRetailPrice : 0;
    const providedCode = typeof data.code === 'string' ? data.code.trim() : '';

    const hasValidId = id && typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
    const prodRef = hasValidId ? doc(db, 'products', id) : doc(collection(db, 'products'));
    const finalId = prodRef.id;
    const counterRef = doc(db, 'sku_counters', 'PRD');

    let maxExistingSeed = 0;
    if (!providedCode) {
      const existingCounterSnap = await getDoc(counterRef).catch(() => null);
      if (!existingCounterSnap || !existingCounterSnap.exists()) {
        const existingSnap = await getDocs(query(collection(db, 'products'), limit(500)));
        maxExistingSeed = parseMaxSkuSequence(
          existingSnap.docs.map((d) => ({ code: d.data()?.code })),
          'PRD'
        );
      }
    }

    let assignedCode = providedCode;
    let sanitizedData: Record<string, any> = {};

    await runTransaction(db, async (transaction) => {
      if (!assignedCode) {
        const counterSnap = await transaction.get(counterRef);
        const nextSeq = counterSnap.exists()
          ? Math.max(1, Math.floor(Number(counterSnap.data()?.lastSequence) || 0) + 1)
          : maxExistingSeed + 1;

        assignedCode = formatSkuCode('PRD', nextSeq);
        transaction.set(counterRef, {
          prefix: 'PRD',
          lastSequence: nextSeq,
          updatedAt: serverTimestamp(),
        });
      }

      sanitizedData = sanitize({
        ...data,
        code: assignedCode,
        product_name: safeName,
        retail_price: safeRetailPrice,
        current_price: Number.isFinite(Number(data.current_price)) ? Number(data.current_price) : safeRetailPrice,
        company: companyVal,
        companyId: (productData as any).companyId || companyVal,
        createdAt: serverTimestamp(),
        salesCount: data.salesCount ?? 0,
        clicksCount: data.clicksCount ?? 0
      });

      transaction.set(prodRef, sanitizedData);
    });

    await createAuditLog(
      'Produtos',
      'Criação',
      finalId,
      safeName,
      { newData: sanitizedData },
      companyVal
    );

    return finalId;
  } catch (fallbackError) {
    console.error("Error in addProduct (client Firestore fallback):", fallbackError);
    handleFirestoreError(fallbackError, OperationType.CREATE, 'products');
    throw fallbackError;
  }
};

export const updateProduct = async (id: string, productData: Partial<Product>) => {
  let apiError: Error | null = null;
  let apiStatus: number | undefined;

  try {
    const res = await fetch(`/api/products/${id}/update`, {
      method: 'POST',
      headers: await getAdminAuthHeaders(true),
      body: JSON.stringify(productData)
    });
    apiStatus = res.status;
    const result = await parseJsonSafe(res);
    if (res.ok && result?.success) {
      return;
    }
    apiError = new Error(result?.error || `Erro ao atualizar produto via API (HTTP ${res.status}).`);
  } catch (error: any) {
    apiError = error instanceof Error ? error : new Error(String(error));
  }

  if (!shouldFallbackToClientFirestore(apiStatus, apiError?.message) || !auth.currentUser) {
    console.error("Error in updateProduct:", apiError);
    throw apiError;
  }

  const path = `products/${id}`;
  try {
    console.warn("[updateProduct] API indisponível/sem credenciais Admin. Atualizando diretamente via Firestore autenticado.");
    const prodRef = doc(db, 'products', id);
    const counterRef = doc(db, 'sku_counters', 'PRD');

    const preReadSnap = await getDoc(prodRef);
    const preOldData = preReadSnap.exists() ? (preReadSnap.data() as Record<string, any>) : {};
    const needsSku = !(typeof preOldData?.code === 'string' && preOldData.code.trim().length > 0);
    let maxExistingSeed = 0;

    if (needsSku) {
      const existingCounterSnap = await getDoc(counterRef).catch(() => null);
      if (!existingCounterSnap || !existingCounterSnap.exists()) {
        const existingSnap = await getDocs(query(collection(db, 'products'), limit(500)));
        maxExistingSeed = parseMaxSkuSequence(
          existingSnap.docs.map((d) => ({ code: d.data()?.code })),
          'PRD'
        );
      }
    }

    let oldData: Record<string, any> = preOldData;
    let sanitizedData: Record<string, any> = {};
    let companyVal = OFFICIAL_COMPANY_ID as CompanyId;

    await runTransaction(db, async (transaction) => {
      const snap = await transaction.get(prodRef);
      oldData = snap.exists() ? (snap.data() as Record<string, any>) : {};
      const existingCode = typeof oldData?.code === 'string' ? oldData.code.trim() : '';

      const { id: _, code: _incomingCode, ...dataWithoutId } = productData as any;
      companyVal = normalizeProductCompany(
        productData.company || (productData as any).companyId || oldData?.company || oldData?.companyId
      );

      let assignedCode = existingCode;
      if (!assignedCode) {
        const counterSnap = await transaction.get(counterRef);
        const nextSeq = counterSnap.exists()
          ? Math.max(1, Math.floor(Number(counterSnap.data()?.lastSequence) || 0) + 1)
          : maxExistingSeed + 1;
        assignedCode = formatSkuCode('PRD', nextSeq);
        transaction.set(counterRef, {
          prefix: 'PRD',
          lastSequence: nextSeq,
          updatedAt: serverTimestamp(),
        });
      }

      const compliancePatch = buildLegacyProductCompliancePatch(oldData, dataWithoutId);

      sanitizedData = sanitize({
        ...dataWithoutId,
        ...compliancePatch,
        code: assignedCode,
        ...(productData.company ? { company: normalizeProductCompany(productData.company) } : {}),
        ...(productData.company || (productData as any).companyId
          ? { companyId: (productData as any).companyId || normalizeProductCompany(productData.company) }
          : {}),
        ...(productData.product_name !== undefined
          ? { product_name: String(productData.product_name).trim().slice(0, 200) || oldData?.product_name || 'Produto' }
          : {}),
        ...(productData.retail_price !== undefined
          ? { retail_price: Math.max(0, Number(productData.retail_price) || 0) }
          : {}),
        updatedAt: serverTimestamp()
      });

      transaction.update(prodRef, sanitizedData);
    });

    const priceObservations =
      productData.current_price !== undefined && oldData?.current_price !== productData.current_price
        ? `Alteração de preço: R$ ${oldData?.current_price || 0} -> R$ ${productData.current_price}`
        : undefined;

    await createAuditLog(
      'Produtos',
      'Alteração',
      id,
      productData.product_name || oldData?.product_name || id,
      {
        oldData,
        newData: { ...oldData, ...sanitizedData },
        details: { observations: priceObservations }
      },
      companyVal
    );
  } catch (fallbackError) {
    console.error("Error in updateProduct (client Firestore fallback):", fallbackError);
    handleFirestoreError(fallbackError, OperationType.UPDATE, path);
    throw fallbackError;
  }
};

export const getProductBOM = async (id: string): Promise<any> => {
  let apiError: Error | null = null;
  let apiStatus: number | undefined;

  try {
    const res = await fetch(`/api/products/${id}/bom`, {
      headers: await getAdminAuthHeaders(false),
    });
    apiStatus = res.status;
    const result = await parseJsonSafe(res);
    if (res.ok && result?.success) {
      return result;
    }
    apiError = new Error(result?.error || `Erro ao buscar ficha técnica via API (HTTP ${res.status}).`);
  } catch (error: any) {
    apiError = error instanceof Error ? error : new Error(String(error));
  }

  if (!shouldFallbackToClientFirestore(apiStatus, apiError?.message) || !auth.currentUser) {
    console.error("Error in getProductBOM:", apiError);
    throw apiError;
  }

  const path = `products/${id}`;
  try {
    const snap = await getDoc(doc(db, 'products', id));
    if (!snap.exists()) {
      throw new Error("Produto não encontrado.");
    }
    const product = snap.data() as Product;

    if (product.isKit) {
      const kitItems = product.kitItems || [];
      const items = await Promise.all(
        kitItems.map(async (item) => {
          let detail: any = null;
          let unitCost = 0;
          if (item.type === 'product') {
            const d = await getDoc(doc(db, 'products', item.id));
            if (d.exists()) {
              detail = d.data();
              unitCost = detail.current_price || 0;
            }
          } else if (item.type === 'insumo') {
            const d = await getDoc(doc(db, 'insumos', item.id));
            if (d.exists()) {
              detail = d.data();
              unitCost = detail.unitValue || detail.unitCost || 0;
            }
          } else if (item.type === 'addon') {
            const d = await getDoc(doc(db, 'addons', item.id));
            if (d.exists()) {
              detail = d.data();
              unitCost = detail.price || 0;
            }
          }

          return {
            id: item.id,
            type: item.type,
            name: detail ? (detail.product_name || detail.name || 'Desconhecido') : 'Desconhecido',
            unit: detail?.unit || 'unid',
            quantity: item.quantity,
            unitCost,
            totalCost: unitCost * item.quantity
          };
        })
      );

      const totalCostCalculated = items.reduce((acc, curr) => acc + curr.totalCost, 0);
      return {
        success: true,
        isKit: true,
        composition: kitItems,
        insumosUtilizados: items,
        custoTotalCalculado: totalCostCalculated
      };
    }

    const insumosList = product.insumos || [];
    const items = await Promise.all(
      insumosList.map(async (item) => {
        const d = await getDoc(doc(db, 'insumos', item.insumoId));
        let detail: any = null;
        let unitCost = 0;
        if (d.exists()) {
          detail = d.data();
          unitCost = detail.unitCost || 0;
        }

        return {
          insumoId: item.insumoId,
          name: detail ? (detail.name || 'Desconhecido') : 'Desconhecido',
          unit: detail?.unit || 'unid',
          quantity: item.quantity,
          unitCost,
          totalCost: unitCost * item.quantity
        };
      })
    );

    const totalCostCalculated = items.reduce((acc, curr) => acc + curr.totalCost, 0);
    return {
      success: true,
      isKit: false,
      composition: insumosList,
      insumosUtilizados: items,
      custoTotalCalculado: totalCostCalculated
    };
  } catch (fallbackError) {
    console.error("Error in getProductBOM (client Firestore fallback):", fallbackError);
    handleFirestoreError(fallbackError, OperationType.GET, path);
    throw fallbackError;
  }
};

export const updateProductBOM = async (id: string, data: any): Promise<any> => {
  let apiError: Error | null = null;
  let apiStatus: number | undefined;

  try {
    const res = await fetch(`/api/products/${id}/bom`, {
      method: 'POST',
      headers: await getAdminAuthHeaders(true),
      body: JSON.stringify(data)
    });
    apiStatus = res.status;
    const result = await parseJsonSafe(res);
    if (res.ok && result?.success) {
      return result;
    }
    apiError = new Error(result?.error || `Erro ao atualizar ficha técnica via API (HTTP ${res.status}).`);
  } catch (error: any) {
    apiError = error instanceof Error ? error : new Error(String(error));
  }

  if (!shouldFallbackToClientFirestore(apiStatus, apiError?.message) || !auth.currentUser) {
    console.error("Error in updateProductBOM:", apiError);
    throw apiError;
  }

  const path = `products/${id}`;
  try {
    const prodRef = doc(db, 'products', id);
    const snap = await getDoc(prodRef);
    if (!snap.exists()) {
      throw new Error("Produto não encontrado.");
    }
    const product = snap.data() as Product;
    const compliancePatch = buildLegacyProductCompliancePatch(product as any, {});
    const companyVal = normalizeProductCompany(product.company || (product as any).companyId);

    if (product.isKit) {
      const kitItems = data?.kitItems;
      if (!Array.isArray(kitItems)) {
        throw new Error("O campo 'kitItems' é obrigatório e deve ser um array.");
      }
      const sanitizedKitItems = sanitize(kitItems);
      await updateDoc(prodRef, {
        ...compliancePatch,
        kitItems: sanitizedKitItems,
        updatedAt: serverTimestamp()
      });
      await createAuditLog(
        'Produtos',
        'Alteração de Ficha Técnica',
        id,
        product.product_name || id,
        {
          oldData: { kitItems: product.kitItems || [] },
          newData: { kitItems: sanitizedKitItems },
          details: { isKit: true }
        },
        companyVal
      );
      return { success: true, message: "Composição do kit atualizada com sucesso." };
    }

    const insumos = data?.insumos;
    if (!Array.isArray(insumos)) {
      throw new Error("O campo 'insumos' é obrigatório e deve ser um array para produtos fabricados.");
    }
    const sanitizedInsumos = sanitize(insumos);
    await updateDoc(prodRef, {
      ...compliancePatch,
      insumos: sanitizedInsumos,
      updatedAt: serverTimestamp()
    });
    await createAuditLog(
      'Produtos',
      'Alteração de Ficha Técnica',
      id,
      product.product_name || id,
      {
        oldData: { insumos: product.insumos || [] },
        newData: { insumos: sanitizedInsumos },
        details: { isKit: false }
      },
      companyVal
    );
    return { success: true, message: "Ficha técnica atualizada com sucesso." };
  } catch (fallbackError) {
    console.error("Error in updateProductBOM (client Firestore fallback):", fallbackError);
    handleFirestoreError(fallbackError, OperationType.UPDATE, path);
    throw fallbackError;
  }
};

export const deleteProduct = async (id: string) => {
  let apiError: Error | null = null;
  let apiStatus: number | undefined;

  try {
    const res = await fetch(`/api/products/${id}/delete`, {
      method: 'POST',
      headers: await getAdminAuthHeaders(true)
    });
    apiStatus = res.status;
    const result = await parseJsonSafe(res);
    if (res.ok && result?.success) {
      return;
    }
    apiError = new Error(result?.error || `Erro ao excluir produto via API (HTTP ${res.status}).`);
  } catch (error: any) {
    apiError = error instanceof Error ? error : new Error(String(error));
  }

  if (!shouldFallbackToClientFirestore(apiStatus, apiError?.message) || !auth.currentUser) {
    console.error("Error in deleteProduct:", apiError);
    throw apiError;
  }

  const path = `products/${id}`;
  try {
    console.warn("[deleteProduct] API indisponível/sem credenciais Admin. Inativando diretamente via Firestore autenticado.");
    const prodRef = doc(db, 'products', id);
    const snap = await getDoc(prodRef);
    if (!snap.exists()) {
      throw new Error("Produto não encontrado.");
    }
    const oldData = snap.data() as Record<string, any>;
    const companyVal = normalizeProductCompany(oldData?.company || oldData?.companyId);
    const compliancePatch = buildLegacyProductCompliancePatch(oldData, {});

    await updateDoc(prodRef, {
      ...compliancePatch,
      isVisible: false,
      updatedAt: serverTimestamp()
    });

    await createAuditLog(
      'Produtos',
      'Exclusão Lógica',
      id,
      oldData.product_name || id,
      { oldData },
      companyVal
    );
  } catch (fallbackError) {
    console.error("Error in deleteProduct (client Firestore fallback):", fallbackError);
    handleFirestoreError(fallbackError, OperationType.UPDATE, path);
    throw fallbackError;
  }
};

export const getInsumos = async (): Promise<Insumo[]> => {
  const path = 'insumos';
  try {
    const snapshot = await getDocs(collection(db, path));
    return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Insumo));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return [];
  }
};

export const addInsumo = async (data: Partial<Insumo>) => {
  let apiError: Error | null = null;
  let apiStatus: number | undefined;

  try {
    const res = await fetch('/api/inventory/insumos', {
      method: 'POST',
      headers: await getAdminAuthHeaders(true),
      body: JSON.stringify(data)
    });
    apiStatus = res.status;
    const result = await parseJsonSafe(res);
    if (res.ok && result?.success) {
      return result.id;
    }
    apiError = new Error(result?.error || `Erro ao criar insumo via API (HTTP ${res.status}).`);
  } catch (error: any) {
    apiError = error instanceof Error ? error : new Error(String(error));
  }

  if (!shouldFallbackToClientFirestore(apiStatus, apiError?.message) || !auth.currentUser) {
    console.error("Error in addInsumo:", apiError);
    throw apiError;
  }

  try {
    if (!data?.name) {
      throw new Error("O nome do item é obrigatório.");
    }
    const prefix = getInsumoSkuPrefix(data);
    const counterRef = doc(db, 'sku_counters', prefix);
    const newDocRef = doc(collection(db, 'insumos'));
    const id = newDocRef.id;
    const compRef = doc(db, 'componentes', id);

    // Pre-read existing insumos once only if the counter doc might need seeding
    const existingCounterSnap = await getDoc(counterRef).catch(() => null);
    let maxExistingSeed = 0;
    if (!existingCounterSnap || !existingCounterSnap.exists()) {
      const existingSnap = await getDocs(query(collection(db, 'insumos'), limit(500)));
      maxExistingSeed = parseMaxSkuSequence(
        existingSnap.docs.map((d) => ({ code: d.data()?.code })),
        prefix
      );
    }

    let generatedCode = '';
    await runTransaction(db, async (transaction) => {
      const counterSnap = await transaction.get(counterRef);
      const nextSeq = counterSnap.exists()
        ? Math.max(1, Math.floor(Number(counterSnap.data()?.lastSequence) || 0) + 1)
        : maxExistingSeed + 1;

      generatedCode = formatSkuCode(prefix, nextSeq);

      transaction.set(counterRef, {
        prefix,
        lastSequence: nextSeq,
        updatedAt: serverTimestamp(),
      });

      const payload = sanitize({
        ...data,
        id,
        code: generatedCode,
        isActive: data.isActive !== undefined ? data.isActive : true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      transaction.set(newDocRef, payload);
      transaction.set(compRef, payload);
    });

    await syncStockAddonDocClient(id, { ...data, id, code: generatedCode, isActive: data.isActive !== undefined ? data.isActive : true });

    await createAuditLog(
      'Estoque',
      'Criação',
      id,
      data.name,
      { newData: { ...data, code: generatedCode } },
      data.companyId
    );
    return id;
  } catch (fallbackError) {
    console.error("Error in addInsumo (client Firestore fallback):", fallbackError);
    handleFirestoreError(fallbackError, OperationType.CREATE, 'insumos');
    throw fallbackError;
  }
};

export const updateInsumo = async (id: string, data: Partial<Insumo>) => {
  let apiError: Error | null = null;
  let apiStatus: number | undefined;

  try {
    const res = await fetch(`/api/inventory/insumos/${id}/update`, {
      method: 'POST',
      headers: await getAdminAuthHeaders(true),
      body: JSON.stringify(data)
    });
    apiStatus = res.status;
    const result = await parseJsonSafe(res);
    if (res.ok && result?.success) {
      return;
    }
    apiError = new Error(result?.error || `Erro ao atualizar insumo via API (HTTP ${res.status}).`);
  } catch (error: any) {
    apiError = error instanceof Error ? error : new Error(String(error));
  }

  if (!shouldFallbackToClientFirestore(apiStatus, apiError?.message) || !auth.currentUser) {
    console.error("Error in updateInsumo:", apiError);
    throw apiError;
  }

  const path = `insumos/${id}`;
  try {
    const insumoRef = doc(db, 'insumos', id);
    const compRef = doc(db, 'componentes', id);
    const snap = await getDoc(insumoRef);
    if (!snap.exists()) {
      throw new Error("Insumo não encontrado.");
    }
    const oldData = snap.data() || {};
    const preservedCode =
      typeof oldData.code === 'string' && oldData.code.trim()
        ? oldData.code.trim()
        : typeof data.code === 'string' && data.code.trim()
        ? data.code.trim()
        : undefined;

    const payload = sanitize({
      ...data,
      ...(preservedCode ? { code: preservedCode } : {}),
      updatedAt: serverTimestamp()
    });

    await updateDoc(insumoRef, payload);
    const compSnap = await getDoc(compRef);
    if (compSnap.exists()) {
      await updateDoc(compRef, payload);
    } else {
      await setDoc(compRef, sanitize({ ...oldData, ...payload }));
    }

    await syncStockAddonDocClient(id, { ...oldData, ...data, id, ...(preservedCode ? { code: preservedCode } : {}) });

    const action = data.quantity !== undefined ? 'Entrada de Estoque' : 'Alteração';
    await createAuditLog(
      'Estoque',
      action,
      id,
      data.name || oldData.name || id,
      {
        oldData,
        newData: { ...oldData, ...data },
        details: {
          observations:
            data.quantity !== undefined ? `Alteração de estoque: ${oldData.quantity || 0} -> ${data.quantity}` : undefined
        }
      },
      data.companyId || oldData.companyId
    );
  } catch (fallbackError) {
    console.error("Error in updateInsumo (client Firestore fallback):", fallbackError);
    handleFirestoreError(fallbackError, OperationType.UPDATE, path);
    throw fallbackError;
  }
};

export const deleteInsumo = async (id: string) => {
  let apiError: Error | null = null;
  let apiStatus: number | undefined;

  try {
    const res = await fetch(`/api/inventory/insumos/${id}/delete`, {
      method: 'POST',
      headers: await getAdminAuthHeaders(true)
    });
    apiStatus = res.status;
    const result = await parseJsonSafe(res);
    if (res.ok && result?.success) {
      return;
    }
    apiError = new Error(result?.error || `Erro ao excluir insumo via API (HTTP ${res.status}).`);
  } catch (error: any) {
    apiError = error instanceof Error ? error : new Error(String(error));
  }

  if (!shouldFallbackToClientFirestore(apiStatus, apiError?.message) || !auth.currentUser) {
    console.error("Error in deleteInsumo:", apiError);
    throw apiError;
  }

  const path = `insumos/${id}`;
  try {
    const insumoRef = doc(db, 'insumos', id);
    const compRef = doc(db, 'componentes', id);
    const snap = await getDoc(insumoRef);
    const oldData = snap.exists() ? snap.data() : null;

    await deleteDoc(insumoRef);
    await deleteDoc(compRef).catch(() => {});
    await syncStockAddonDocClient(id, null, { forceDeactivate: true });

    if (oldData) {
      await createAuditLog('Estoque', 'Exclusão', id, oldData.name || id, { oldData }, oldData.companyId);
    }
  } catch (fallbackError) {
    console.error("Error in deleteInsumo (client Firestore fallback):", fallbackError);
    handleFirestoreError(fallbackError, OperationType.DELETE, path);
    throw fallbackError;
  }
};

export const addMemory = async (data: Omit<Memory, 'id'>) => {
  const path = 'memories';
  try {
    const docRef = await addDoc(collection(db, path), sanitize({ ...data, createdAt: serverTimestamp() }));
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
};

export const updateMemory = async (id: string, data: Partial<Memory>) => {
  const path = `memories/${id}`;
  try {
    await updateDoc(doc(db, path), sanitize(data));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
};

export const deleteMemory = async (id: string) => {
  const path = `memories/${id}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
};

export const subscribeToInsumos = (callback: (insumos: Insumo[]) => void) => {
  const path = 'insumos';
  return onSnapshot(query(collection(db, path), limit(500)), (snapshot) => {
    callback(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Insumo)));
  }, (error) => {
    handleFirestoreError(error, OperationType.GET, path, false);
  });
};

export const normalizeStatus = (status: any): any => {
  if (!status) return 'novo pedido';
  if (typeof status !== 'string') return 'novo pedido';
  
  const s = status.trim().toLowerCase();
  
  switch (s) {
    // 1. Novo Pedido
    case 'novo':
    case 'novo_pedido':
    case 'novo-pedido':
    case 'novo pedido':
      return 'novo pedido';

    // 2. Orçamento
    case 'quote':
    case 'orcamento':
    case 'orçamento':
    case 'draft':
      return 'quote';

    // 3. Aguardando Pagamento / Pending
    case 'pending':
    case 'waiting_payment':
    case 'aguardando_pagamento':
    case 'aguardando pagamento':
      return 'waiting_payment';

    // 4. Aprovação Arte / Approved
    case 'approval':
    case 'aprovacao':
    case 'aprovação':
    case 'aprovacao_arte':
    case 'aprovacao de arte':
    case 'aprovado':
    case 'approved':
      return 'approval';

    // 5. Aguardando Sinal
    case 'waiting_deposit':
    case 'sinal_pendente':
    case 'aguardando_sinal':
    case 'aguardando sinal':
      return 'waiting_deposit';

    // 6. Aguardando Produção
    case 'waiting_production':
    case 'aguardando_producao':
    case 'aguardando produção':
    case 'aguardando producao':
      return 'waiting_production';

    // 7. Em Produção
    case 'production':
    case 'em_producao':
    case 'em produção':
    case 'producao':
    case 'produção':
    case 'in_production':
      return 'production';

    // 8. Montagem
    case 'assembly':
    case 'montagem':
    case 'em_montagem':
    case 'em montagem':
      return 'assembly';

    // 9. Conferência
    case 'conferencing':
    case 'conferencia':
    case 'conferência':
      return 'conferencing';

    // 10. Pronto para entrega
    case 'ready':
    case 'pronto':
    case 'pronto_entrega':
    case 'pronto para entrega':
    case 'pronto para retirada':
    case 'pronto_retirada':
      return 'ready';

    // 10.5 Aguardando Liberação de Entrega (Pagamento Restante)
    case 'waiting_delivery_release':
    case 'aguardando_liberacao_entrega':
    case 'aguardando liberação de entrega':
    case 'aguardando liberacao de entrega':
    case 'waiting_remaining':
    case 'aguardando o pagamento restante':
      return 'waiting_delivery_release';

    // 11. Embalagem
    case 'packaging':
    case 'embalagem':
    case 'em_embalagem':
    case 'em embalagem':
      return 'packaging';

    // 12. À Caminho / Em Entrega / Enviado
    case 'delivery':
    case 'a_caminho':
    case 'a caminho':
    case 'à caminho':
    case 'enviado':
    case 'em entrega':
    case 'em_entrega':
    case 'shipped':
      return 'delivery';

    // 13. Entregue
    case 'delivered':
    case 'entregue':
      return 'delivered';

    // 14. Concluído / Finalizado
    case 'finalized':
    case 'finalizado':
      return 'finalized';

    // 15. Totalmente Pago / Pago
    case 'fully_paid':
    case 'concluido':
    case 'concluído':
    case 'paid':
      return 'fully_paid';

    // 16. Cancelado
    case 'cancelled':
    case 'cancelado':
      return 'cancelled';

    default:
      return status;
  }
};

export const DEDUCT_STATUSES = [
  'novo pedido', 'approval', 'production', 'conferencing', 'assembly', 
  'ready', 'waiting_delivery_release', 'packaging', 'delivered', 'delivery', 'paid', 'fully_paid', 
  'finalized', 'waiting_production'
];

const orderStockMutexes = new Map<string, Promise<any>>();

const runWithMutex = async (orderId: string, fn: () => Promise<any>) => {
  while (orderStockMutexes.has(orderId)) {
    try {
      await orderStockMutexes.get(orderId);
    } catch (e) {}
  }
  const promise = fn();
  orderStockMutexes.set(orderId, promise);
  try {
    return await promise;
  } finally {
    orderStockMutexes.delete(orderId);
  }
};

interface StockRequirement {
  products: { [productId: string]: number };
  insumos: { [insumoId: string]: number };
  addons: { [addonId: string]: number };
}

function getStockRequirements(items: CartItem[]): StockRequirement {
  const reqs: StockRequirement = { products: {}, insumos: {}, addons: {} };
  for (const item of items) {
    const qty = item.quantity || 1;
    if (item.productId && !item.isKit) {
      reqs.products[item.productId] = (reqs.products[item.productId] || 0) + qty;
      
      if (item.insumos && item.insumos.length > 0) {
        for (const req of item.insumos) {
          reqs.insumos[req.insumoId] = (reqs.insumos[req.insumoId] || 0) + (req.quantity * qty);
        }
      }
    }
    if (item.isKit && item.kitItems && item.kitItems.length > 0) {
      for (const ki of item.kitItems) {
        const itemQty = ki.quantity * qty;
        if (ki.type === 'product') {
          reqs.products[ki.id] = (reqs.products[ki.id] || 0) + itemQty;
        } else if (ki.type === 'insumo') {
          reqs.insumos[ki.id] = (reqs.insumos[ki.id] || 0) + itemQty;
        } else if (ki.type === 'addon') {
          reqs.addons[ki.id] = (reqs.addons[ki.id] || 0) + itemQty;
        }
      }
    }
  }
  return reqs;
}

export const adjustStockForOrderItems = async (
  orderId: string,
  _orderCode: string,
  _oldItems: CartItem[],
  newItems: CartItem[],
  userId?: string
) => {
  try {
    const res = await fetch('/api/inventory/adjust-order', {
      method: 'POST',
      headers: await getAdminAuthHeaders(true),
      body: JSON.stringify({ orderId, newItems, userId })
    });
    const result = await res.json();
    if (!result.success) {
      throw new Error(result.error || 'Erro ao ajustar estoque do pedido.');
    }
    return result;
  } catch (err) {
    console.error("Error in adjustStockForOrderItems:", err);
  }
};

export const reserveStockForOrder = async (orderId: string, orderData: Order, userId?: string) => {
  try {
    const res = await fetch('/api/inventory/reserve-order', {
      method: 'POST',
      headers: await getAdminAuthHeaders(true),
      body: JSON.stringify({ orderId, orderData, userId })
    });
    const result = await res.json();
    if (!result.success) throw new Error(result.error);
    return result;
  } catch (error: any) {
    console.error("Error in reserveStockForOrder:", error);
    throw error;
  }
};

export const deductStockForOrder = async (orderId: string, orderData: Order, userId?: string) => {
  try {
    const res = await fetch('/api/inventory/deduct-order', {
      method: 'POST',
      headers: await getAdminAuthHeaders(true),
      body: JSON.stringify({ orderId, orderData, userId, allowPartialStock: true })
    });
    const result = await res.json();
    if (!result.success) throw new Error(result.error);
    return result;
  } catch (error: any) {
    console.error("Error in deductStockForOrder:", error);
    throw error;
  }
};

export const restoreStockForOrder = async (
  orderId: string,
  orderData: Order,
  recoveredItems?: Array<{ insumoId: string; quantity: number }>,
  userId?: string,
  notes?: string
) => {
  try {
    const res = await fetch('/api/inventory/restore-order', {
      method: 'POST',
      headers: await getAdminAuthHeaders(true),
      body: JSON.stringify({
        orderId,
        orderData,
        recoveredItems: Array.isArray(recoveredItems) ? recoveredItems : [],
        userId,
        notes,
      })
    });
    const result = await res.json();
    if (!result.success) throw new Error(result.error);
    return result;
  } catch (error: any) {
    console.error("Error in restoreStockForOrder:", error);
    throw error;
  }
};

export const updateOrder = async (orderId: string, data: Partial<Order>) => {
  const path = `sales/${orderId}`;
  const { id: _, ...dataWithoutId } = data as any;
  try {
    let finalData = { ...dataWithoutId };
    
    if (finalData.status) {
      finalData.status = normalizeStatus(finalData.status);
      if (finalData.status === 'fully_paid') {
        finalData.paymentStatus = 'paid';
      }
    }

    const orderRef = doc(db, 'orders', orderId);
    let orderData = (data as Order); // Fallback
    let orderSnap: any = null;
    
    try {
      orderSnap = await getDoc(orderRef);
      if (orderSnap.exists()) {
        const dbData = orderSnap.data() as any;
        if (dbData.status) {
          dbData.status = normalizeStatus(dbData.status);
        }
        orderData = { ...dbData, ...data } as Order; // Merged
        if (orderData.status) {
          orderData.status = normalizeStatus(orderData.status);
        }
        if (orderData.status === 'fully_paid') {
          orderData.paymentStatus = 'paid';
        }
      }
    } catch (err) {
      console.warn("Could not read order data for merging (expected if public user):", err);
    }

    // Automatic PRONTO transition rule:
    // - Full payment approved / zero remaining -> À Caminho ('delivery')
    // - Remaining balance > 0 -> Generate unique public slug/URL & move to Aguardando Liberação de Entrega ('waiting_delivery_release')
    if (finalData.status === 'ready') {
      const mergedForReady = { ...(orderSnap?.exists?.() ? orderSnap.data() : {}), ...orderData, ...finalData };
      const totalVal = Math.max(0, Number(mergedForReady.total || 0));
      const paidVal = resolveOrderPaidAmount(mergedForReady);
      const remainingVal = resolveOrderRemainingAmount(mergedForReady);
      const isFullyPaidReady =
        mergedForReady.paymentStatus === 'paid' ||
        (totalVal > 0 && remainingVal <= 0.009);

      if (isFullyPaidReady) {
        finalData.status = 'delivery';
        finalData.paidAmount = Number((paidVal || totalVal).toFixed(2));
        finalData.remainingValue = 0;
        finalData.remainingAmount = 0;
      } else {
        const slug =
          mergedForReady.remainingPaymentSlug ||
          generateRemainingPaymentSlug(mergedForReady.code || orderId);
        const url = buildRemainingPaymentUrl(slug);
        finalData.status = 'waiting_delivery_release';
        finalData.remainingPaymentSlug = slug;
        finalData.remainingPaymentUrl = url;
        finalData.paidAmount = Number(paidVal.toFixed(2));
        finalData.remainingValue = Number(remainingVal.toFixed(2));
        finalData.remainingAmount = Number(remainingVal.toFixed(2));
      }
      orderData.status = finalData.status;
    }

    // Preserve historical payments and recompute unified financial summary when financial fields change
    if (orderSnap?.exists?.()) {
      const dbOrderData = orderSnap.data() as Order;
      const existingPayments = Array.isArray(dbOrderData.payments) ? dbOrderData.payments : [];
      if (existingPayments.length > 0 && Array.isArray(finalData.payments)) {
        const incomingIds = new Set(finalData.payments.map((p: any) => p?.id).filter(Boolean));
        const missingOld = existingPayments.filter((p: any) => p?.id && !incomingIds.has(p.id));
        if (missingOld.length > 0) {
          finalData.payments = existingPayments;
        }
      }

      const financialKeys = [
        'items',
        'discount',
        'shippingCost',
        'pickupFee',
        'deliveryType',
        'total',
        'subtotal',
        'productsTotal',
        'operationType',
      ];
      const hasFinancialChange = financialKeys.some((k) =>
        Object.prototype.hasOwnProperty.call(finalData, k)
      );
      const explicitEdit =
        Object.prototype.hasOwnProperty.call(finalData, 'discount') ||
        Object.prototype.hasOwnProperty.call(finalData, 'items') ||
        Object.prototype.hasOwnProperty.call(finalData, 'shippingCost');
      const dbIsPaid =
        String(dbOrderData.paymentStatus || '').toLowerCase().trim() === 'paid' ||
        String(dbOrderData.status || '').toLowerCase().trim() === 'fully_paid';

      if (hasFinancialChange && (!dbIsPaid || explicitEdit)) {
        const mergedForFinancials = {
          ...dbOrderData,
          ...finalData,
          payments: Array.isArray(finalData.payments) ? finalData.payments : existingPayments,
        };
        const financials = computeOrderFinancials(mergedForFinancials, {
          preserveStoredTotalIfPaid: dbIsPaid && !explicitEdit,
        });

        finalData.subtotal = financials.subtotal;
        finalData.productsTotal = financials.subtotal;
        finalData.discount = financials.discount;
        finalData.shippingCost = financials.shippingCost;
        finalData.pickupFee = financials.pickupFee;
        finalData.total = financials.total;
        finalData.paidAmount = financials.paidAmount;
        finalData.remainingValue = financials.remainingValue;
        finalData.remainingAmount = financials.remainingAmount;
        finalData.paymentStatus = financials.paymentStatus;

        const isLegacyPartial =
          Boolean(dbOrderData.hasSignal) && dbOrderData.paymentStatus === 'partial';
        if (!isLegacyPartial) {
          finalData.hasSignal = false;
          finalData.signalValue = 0;
          finalData.paymentModality = 'full';
          finalData.paymentMode = 'full';
        }

        if (shouldInvalidatePendingMpPreference(dbOrderData, financials.total)) {
          Object.assign(finalData, CLEARED_MP_PREFERENCE_FIELDS, {
            mpPreferenceInvalidatedAt: new Date().toISOString(),
          });
        }

        orderData.subtotal = finalData.subtotal;
        orderData.productsTotal = finalData.productsTotal;
        orderData.discount = finalData.discount;
        orderData.shippingCost = finalData.shippingCost;
        orderData.pickupFee = finalData.pickupFee;
        orderData.total = finalData.total;
        orderData.paidAmount = finalData.paidAmount;
        orderData.remainingValue = finalData.remainingValue;
        orderData.remainingAmount = finalData.remainingAmount;
        orderData.paymentStatus = finalData.paymentStatus;
      }
    }

    // Never create new partial/manual split payments via legacy payAmount property
    if (finalData.payAmount !== undefined) {
      delete finalData.payAmount;
    }

    // Centralized stock lifecycle via backend API (prevents duplicate or conflicting deductions)
    if (orderSnap?.exists?.()) {
      const dbOrderData = orderSnap.data() as Order;
      const oldStatus = normalizeStatus(dbOrderData.status);
      const newStatus = finalData.status || oldStatus;
      const wasDeducted = dbOrderData.insumosDeducted === true;
      const wasReserved = dbOrderData.stockControl?.state === 'reserved';
      const actor = data.updatedBy
        ? resolveActorDisplayName(data.updatedBy, { actorType: 'admin', fallback: getCurrentAdminDisplayName(auth.currentUser) })
        : getCurrentAdminDisplayName(auth.currentUser);
      const consumeStatuses = ['production', 'assembly', 'conferencing', 'packaging', 'ready', 'waiting_delivery_release', 'delivery', 'delivered'];
      const reserveStatuses = ['approved', 'paid', 'fully_paid', 'waiting_production'];

      // Let server control authoritative stock flags so stale client payloads never overwrite them
      delete finalData.insumosDeducted;
      delete finalData.stockControl;

      if (newStatus === 'cancelled' && oldStatus !== 'cancelled') {
        await restoreStockForOrder(orderId, orderData, [], actor);
      } else if (consumeStatuses.includes(newStatus)) {
        if (!wasDeducted) {
          await deductStockForOrder(orderId, orderData, actor);
        } else if (finalData.items || data.items) {
          await adjustStockForOrderItems(orderId, dbOrderData.code || orderId, dbOrderData.items || [], finalData.items || data.items || [], actor);
        }
      } else if (reserveStatuses.includes(newStatus)) {
        if (!wasReserved && !wasDeducted) {
          await reserveStockForOrder(orderId, orderData, actor);
        } else if (finalData.items || data.items) {
          await adjustStockForOrderItems(orderId, dbOrderData.code || orderId, dbOrderData.items || [], finalData.items || data.items || [], actor);
        }
      } else if ((wasReserved || wasDeducted) && (finalData.items || data.items)) {
        await adjustStockForOrderItems(orderId, dbOrderData.code || orderId, dbOrderData.items || [], finalData.items || data.items || [], actor);
      }
    }

    // AUTOMATIC TIMELINE INTEGRATION
    if (orderSnap?.exists?.()) {
      const dbOrderData = orderSnap.data() as Order;
      
      let existingTimeline: OrderTimelineEvent[] = dbOrderData.timeline || [];
      if (!Array.isArray(existingTimeline)) {
        existingTimeline = [];
      }

      // Handle legacy orders with no history: prepend standard initial event
      if (existingTimeline.length === 0) {
        existingTimeline.push({
          id: 'imported_' + Date.now(),
          date: new Date().toISOString().split('T')[0],
          time: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
          description: "Pedido importado para o novo sistema de Timeline",
          user: "Sistema",
          timestamp: Date.now()
        });
      }

      const now = new Date();
      const dateStr = now.toISOString().split('T')[0];
      const timeStr = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const userStr = data.updatedBy
        ? resolveActorDisplayName(data.updatedBy, { actorType: 'admin', fallback: getCurrentAdminDisplayName(auth.currentUser) })
        : getCurrentAdminDisplayName(auth.currentUser);

      let timelineAdded = false;

      // 1. Status alteration
      if (finalData.status && finalData.status !== dbOrderData.status) {
        let desc = "Status alterado";
        const s = finalData.status.toLowerCase();
        if (s === 'production') {
          desc = "Pedido enviado para produção";
        } else if (s === 'delivered') {
          desc = "Pedido entregue";
        } else if (s === 'cancelled') {
          desc = "Pedido cancelado";
        } else if (s === 'fully_paid' || s === 'finalized') {
          desc = "Pedido finalizado";
        } else {
          const statusMap: Record<string, string> = {
            "novo pedido": "Novo Pedido",
            "quote": "Orçamento",
            "orçamento": "Orçamento",
            "waiting_payment": "Aguardando Pagamento",
            "waiting_deposit": "Sinal (Legado)",
            "approval": "Aprovação",
            "assembly": "Montagem",
            "conferencing": "Conferência",
            "packaging": "Embalagem",
            "ready": "Pronto para Entregar",
            "waiting_delivery_release": "Aguardando Liberação de Entrega",
            "delivery": "À Caminho",
            "delivered": "Entregue/Recebido",
            "fully_paid": "Entregue/Recebido",
            "cancelled": "Cancelado"
          };
          const label = statusMap[s] || finalData.status;
          desc = `Status alterado para: ${label}`;
        }

        existingTimeline.push({
          id: 'status_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
          date: dateStr,
          time: timeStr,
          description: desc,
          user: userStr,
          timestamp: Date.now()
        });
        timelineAdded = true;
      }

      // 2. Payment registered
      const oldPaymentsCount = dbOrderData.payments?.length || 0;
      const newPaymentsCount = finalData.payments?.length || 0;
      if (newPaymentsCount > oldPaymentsCount) {
        const newPay = finalData.payments[finalData.payments.length - 1];
        const amountStr = newPay ? ` no valor de R$ ${newPay.amount.toFixed(2).replace('.', ',')}` : '';
        const methodStr = newPay ? ` via ${newPay.method.toUpperCase()}` : '';
        existingTimeline.push({
          id: 'payment_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
          date: dateStr,
          time: timeStr,
          description: `Pagamento registrado${amountStr}${methodStr}`,
          user: userStr,
          timestamp: Date.now()
        });
        timelineAdded = true;
      }

      // 3. Other edits
      const isEditEvent = !timelineAdded && (
        (finalData.items && JSON.stringify(finalData.items) !== JSON.stringify(dbOrderData.items)) ||
        (finalData.deliveryDate && finalData.deliveryDate !== dbOrderData.deliveryDate) ||
        (finalData.customizationName && finalData.customizationName !== dbOrderData.customizationName) ||
        (finalData.customizationTheme && finalData.customizationTheme !== dbOrderData.customizationTheme) ||
        (finalData.customizationColors && finalData.customizationColors !== dbOrderData.customizationColors) ||
        (finalData.customizationArtText && finalData.customizationArtText !== dbOrderData.customizationArtText) ||
        (finalData.customizationNotes && finalData.customizationNotes !== dbOrderData.customizationNotes) ||
        (finalData.observations && finalData.observations !== dbOrderData.observations) ||
        (finalData.total !== undefined && finalData.total !== dbOrderData.total)
      );

      if (isEditEvent) {
        existingTimeline.push({
          id: 'edit_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
          date: dateStr,
          time: timeStr,
          description: "Pedido editado",
          user: userStr,
          timestamp: Date.now()
        });
        timelineAdded = true;
      }

      if (timelineAdded) {
        finalData.timeline = existingTimeline;
      }

      // Structured field-level change history (never overwrite existing entries)
      const nextVersion = Math.max(1, Number(dbOrderData.currentVersion || 1)) + 1;
      const adminDiffEntries = computeOrderChangeEntries(dbOrderData, finalData, {
        actor: 'admin',
        actorName: userStr,
        version: nextVersion,
      });
      if (adminDiffEntries.length > 0) {
        const baseHistory =
          Array.isArray(dbOrderData.changeHistory) && dbOrderData.changeHistory.length > 0
            ? dbOrderData.changeHistory
            : [createInitialOrderChangeEntry(dbOrderData, 'admin', 'Administrador')];
        finalData.changeHistory = appendOrderChangeHistory(baseHistory, adminDiffEntries);
        finalData.currentVersion = nextVersion;
      }
    }

    await updateDoc(doc(db, 'orders', orderId), sanitize(finalData));

    if (orderSnap?.exists?.()) {
      const dbOrderData = orderSnap.data() as Order;
      // Persist immutable version snapshot when Admin modified order fields
      if (finalData.currentVersion && finalData.currentVersion > Number(dbOrderData.currentVersion || 1)) {
        try {
          const mergedOrder = { ...dbOrderData, ...finalData };
          await addDoc(collection(db, 'orders', orderId, 'versions'), sanitize({
            orderId,
            version: finalData.currentVersion,
            author: 'admin',
            actorName: data.updatedBy
              ? resolveActorDisplayName(data.updatedBy, { actorType: 'admin', fallback: getCurrentAdminDisplayName(auth.currentUser) })
              : getCurrentAdminDisplayName(auth.currentUser),
            comment: 'Alteração realizada pelo painel administrativo',
            total: Number(mergedOrder.total || 0),
            itemsCount: Array.isArray(mergedOrder.items) ? mergedOrder.items.length : 0,
            snapshot: {
              customerName: mergedOrder.customerName || '',
              customerCpfCnpj: mergedOrder.customerCpfCnpj || '',
              contact: mergedOrder.contact || '',
              deliveryType: mergedOrder.deliveryType || 'delivery',
              address: mergedOrder.address || '',
              retiradaDate: mergedOrder.retiradaDate || '',
              retiradaTime: mergedOrder.retiradaTime || '',
              subtotal: Number(mergedOrder.subtotal ?? mergedOrder.productsTotal ?? 0),
              shippingCost: Number(mergedOrder.shippingCost || 0),
              pickupFee: Number(mergedOrder.pickupFee || 0),
              discount: Number(mergedOrder.discount || 0),
              total: Number(mergedOrder.total || 0),
              items: Array.isArray(mergedOrder.items) ? mergedOrder.items : [],
              observations: mergedOrder.observations || '',
            },
            createdAt: serverTimestamp(),
          }));
        } catch (verErr) {
          console.warn('Non-blocking version snapshot write error on Admin edit:', verErr);
        }
      }
      await createAuditLog('Pedidos', 'Alteração', orderId, dbOrderData.code || orderId, { oldData: dbOrderData, newData: { ...dbOrderData, ...finalData } }, dbOrderData.companyId);
    }

    // Finance status synchronization, restoration and shielding (ERP-087, ERP-088, ERP-103)
    try {
      const dbOrderData = orderSnap?.exists() ? (orderSnap.data() as Order) : null;
      const oldStatus = dbOrderData ? normalizeStatus(dbOrderData.status) : 'novo pedido';
      const newStatus = finalData.status || oldStatus;
      
      const isReopened = (oldStatus === 'cancelled' && newStatus !== 'cancelled');
      const isCanceledNow = (newStatus === 'cancelled');
      
      const isPaidNow = (data.paymentStatus === 'paid' || finalData.paymentStatus === 'paid' || ['paid', 'fully_paid'].includes(newStatus));
      
      const orderCode = dbOrderData ? dbOrderData.code : null;
      
      // Find all finance entries matching orderId or orderCode
      const financeQuery1 = query(collection(db, 'finance'), where('orderId', '==', orderId));
      const financeSnap1 = await getDocs(financeQuery1);
      const docsToUpdate = new Map();
      for (const fDoc of financeSnap1.docs) {
        docsToUpdate.set(fDoc.id, fDoc);
      }
      if (orderCode && orderCode !== orderId) {
        const financeQuery2 = query(collection(db, 'finance'), where('orderId', '==', orderCode));
        const financeSnap2 = await getDocs(financeQuery2);
        for (const fDoc of financeSnap2.docs) {
          docsToUpdate.set(fDoc.id, fDoc);
        }
      }
      
      for (const [fDocId, fDoc] of docsToUpdate.entries()) {
        const fData = fDoc.data();
        
        if (isCanceledNow) {
          // If canceled, all docs go to cancelled status
          if (fData.status !== 'cancelled') {
            await updateDoc(doc(db, 'finance', fDocId), { status: 'cancelled' });
            console.log(`✅ Sincronização Financeira: Registro ${fDocId} atualizado para status "cancelled" para o pedido ${orderId}`);
          }
        } else if (isReopened) {
          // If reopened from cancelled, restore status
          let restoredStatus: 'paid' | 'pending' = 'pending';
          if (fData.category === 'Quitação de Parcela') {
            restoredStatus = 'paid';
          } else if (fData.category === 'Venda de Produto') {
            restoredStatus = isPaidNow ? 'paid' : 'pending';
          } else {
            restoredStatus = 'paid';
          }
          await updateDoc(doc(db, 'finance', fDocId), { status: restoredStatus });
          console.log(`✅ Sincronização Financeira: Registro ${fDocId} restaurado para status "${restoredStatus}" ao reabrir o pedido ${orderId}`);
        } else {
          // Regular status/payment changes (shielding against manual inconsistencies)
          if (isPaidNow) {
            // Update everything to paid
            if (fData.status !== 'paid') {
              await updateDoc(doc(db, 'finance', fDocId), { status: 'paid' });
              console.log(`✅ Sincronização Financeira: Registro ${fDocId} atualizado para status "paid" para o pedido ${orderId}`);
            }
          } else {
            // If the order is unpaid/partially paid, keep "Venda de Produto" pending and synced with new total,
            // while historical "Quitação de Parcela" remains 'paid'.
            if (fData.category === 'Venda de Produto') {
              const financePatch: Record<string, any> = {};
              if (fData.status !== 'pending') {
                financePatch.status = 'pending';
              }
              if (
                finalData.total !== undefined &&
                Math.abs(Number(fData.value || 0) - Number(finalData.total)) >= 0.01
              ) {
                financePatch.value = Number(finalData.total);
              }
              if (Object.keys(financePatch).length > 0) {
                await updateDoc(doc(db, 'finance', fDocId), financePatch);
                console.log(`✅ Sincronização Financeira: Venda de Produto ${fDocId} atualizada para o pedido ${orderId}`, financePatch);
              }
            } else if (fData.category === 'Quitação de Parcela') {
              if (fData.status !== 'paid') {
                await updateDoc(doc(db, 'finance', fDocId), { status: 'paid' });
                console.log(`✅ Sincronização Financeira: Quitação de Parcela ${fDocId} mantida/atualizada como "paid"`);
              }
            }
          }
        }
      }
    } catch (syncErr) {
      console.warn("Error during finance status sync/restoration:", syncErr);
    }

    // Audit Log for status change
    if (data.status && orderSnap.exists() && orderSnap.data().status !== data.status) {
      await createAuditLog(
        'Pedidos', 
        'Mudança de Status', 
        orderId, 
        (orderData.code || orderId), 
        { 
          oldData: orderSnap.data().status, 
          newData: data.status,
          details: { observations: `Status alterado de ${orderSnap.data().status} para ${data.status}` }
        }, 
        orderData.companyId
      );
    } else {
      await createAuditLog(
        'Pedidos', 
        'Alteração', 
        orderId, 
        (orderData.code || orderId), 
        { 
          oldData: orderSnap?.exists?.() ? orderSnap.data() : {}, 
          newData: finalData 
        }, 
        orderData.companyId
      );
    }

    // Telegram Notifications for status change
    try {
      if (data.status && orderSnap.exists() && orderSnap.data().status !== data.status) {
        const baseUrl = window.location.origin;
        if (data.status === 'production' || data.status === 'paid' || data.status === 'fully_paid') {
          // Could be considered payment confirmed depending on previous state
          if (orderSnap.data().status === 'waiting_payment' || orderSnap.data().status === 'novo pedido') {
            sendTelegramNotification('payment_confirmed', `💰 PAGAMENTO CONFIRMADO\n\nPedido: #${orderData.code || orderId}\n\nCliente:\n${orderData.customerName || 'Não informado'}\n\nValor:\n${formatCurrency(orderData.total || 0)}\n\nForma:\n${resolvePaymentMethodLabelPT((orderData as any).paymentMethod || (orderData as any).payment_method, 'Não informado')}\n\nAbrir Pedido:\n${baseUrl}/admin/pedidos/${orderId}`);
          }
        } else if (data.status === 'cancelled' || (data.status as any) === 'cancelado') {
          sendTelegramNotification('order_canceled', `❌ PEDIDO CANCELADO\n\nPedido: #${orderData.code || orderId}\n\nCliente:\n${orderData.customerName || 'Não informado'}\n\nAbrir Pedido:\n${baseUrl}/admin/pedidos/${orderId}`);
        } else if (data.status === 'delivered') {
          sendTelegramNotification('order_completed', `📦 PEDIDO FINALIZADO\n\nPedido: #${orderData.code || orderId}\n\nCliente:\n${orderData.customerName || 'Não informado'}\n\nAbrir Pedido:\n${baseUrl}/admin/pedidos/${orderId}`);
        }
      }
    } catch(e) {}

    // Dynamic recalculation of CRM Indicators
    try {
      const dbOrderData = orderSnap?.exists() ? (orderSnap.data() as Order) : undefined;
      await syncCustomerIndicatorsForOrder(orderData, orderData.companyId, dbOrderData);
    } catch (e) {
      console.warn("Non-blocking customer CRM indicators sync error in updateOrder:", e);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
};

export const updateOrderStatus = async (orderId: string, newStatus: Order['status'], items?: CartItem[]) => {
  return updateOrder(orderId, { status: newStatus, items });
};

export const deleteOrder = async (orderId: string) => {
  const path = `orders/${orderId}`;
  try {
    const orderRef = doc(db, 'orders', orderId);
    const snap = await getDoc(orderRef);
    const oldData = snap.exists() ? (snap.data() as Partial<Order>) : {};

    await deleteDoc(orderRef);

    await createAuditLog(
      'Pedidos',
      'Exclusão',
      orderId,
      oldData.code ? `Pedido #${oldData.code}` : orderId,
      { oldData },
      oldData.companyId
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
};

export const saveSale = async (data: any) => {
  const path = 'orders';
  try {
    if (data.deliveryType && data.deliveryType !== 'retirada') {
      const addressVal = (data.address || '').trim();
      if (!addressVal) {
        throw new Error("Endereço é obrigatório para pedidos que exigem entrega.");
      }
      const segments = addressVal.split(',').map((s: string) => s.trim()).filter(Boolean);
      if (segments.length < 3 || addressVal.length < 15) {
        throw new Error("O endereço fornecido está incompleto. Por favor, forneça o endereço completo (Rua, Número, Bairro, Cidade).");
      }
    }

    const today = new Date();
    const deliveryDate = calculateDeliveryDate(today, 7);
    
    const resolvedCompanyId: CompanyId = data.id
      ? preserveOrDefaultCompanyId(data.companyId)
      : OFFICIAL_COMPANY_ID;
    const isKitOrder = data.items && data.items.some((item: any) => item.isKit);
    const code = data.code || (isKitOrder ? await generateUniqueKitCode() : await generateUniqueOrderCode(resolvedCompanyId));
    const trackingToken = data.trackingToken || generateTrackingToken();
    const trackingLinkCreatedAt = data.trackingLinkCreatedAt || new Date().toISOString();
    const reviewToken = data.reviewToken || (() => {
      const bytes = new Uint8Array(24);
      if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        crypto.getRandomValues(bytes);
      } else {
        for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
      }
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    })();
    const reviewLinkCreatedAt = data.reviewLinkCreatedAt || new Date().toISOString();
    const resolvedCreateActor =
      data.source && data.source !== 'admin'
        ? resolveActorDisplayName(data.customerName, { actorType: 'customer', customerName: data.customerName, fallback: 'Cliente' })
        : data.updatedBy
          ? resolveActorDisplayName(data.updatedBy, { actorType: 'admin', fallback: getCurrentAdminDisplayName(auth.currentUser) })
          : auth.currentUser
            ? getCurrentAdminDisplayName(auth.currentUser)
            : 'Sistema';
    const initialChangeEntry = createInitialOrderChangeEntry(
      data,
      data.source && data.source !== 'admin' ? 'customer' : 'admin',
      resolvedCreateActor
    );
    
    const normalizedStatus = normalizeStatus(data.status || 'novo pedido');

    const now = new Date();
    const createdEvent: OrderTimelineEvent = {
      id: 'created_' + Date.now(),
      date: now.toISOString().split('T')[0],
      time: now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      description: "Pedido criado",
      user: resolvedCreateActor,
      timestamp: Date.now()
    };

    const financials = computeOrderFinancials(
      { ...data, payments: [] },
      { preserveStoredTotalIfPaid: false }
    );
    const isInvestmentOrder = (data.operationType || 'sale') === 'investment';

    const saleData = sanitize({
      ...data,
      subtotal: financials.subtotal,
      productsTotal: financials.subtotal,
      discount: financials.discount,
      shippingCost: financials.shippingCost,
      pickupFee: financials.pickupFee,
      total: financials.total,
      paidAmount: 0,
      remainingValue: isInvestmentOrder ? 0 : financials.total,
      remainingAmount: isInvestmentOrder ? 0 : financials.total,
      paymentStatus: isInvestmentOrder ? 'paid' : 'pending',
      paymentModality: 'full',
      paymentMode: 'full',
      hasSignal: false,
      signalValue: 0,
      payments: [],
      paymentMethod: data.paymentMethod || (isInvestmentOrder ? 'Investimento' : 'Mercado Pago (Integral)'),
      companyId: resolvedCompanyId,
      operationType: data.operationType || 'sale',
      timeline: [createdEvent],
      changeHistory: Array.isArray(data.changeHistory) && data.changeHistory.length > 0 ? data.changeHistory : [initialChangeEntry],
      currentVersion: Number(data.currentVersion || 1),
      approvalStatus: data.approvalStatus || 'pending',
      createdAt: serverTimestamp(),
      dateFormatted: formatDate(today),
      code: code,
      trackingToken,
      trackingLinkCreatedAt,
      reviewToken,
      reviewLinkCreatedAt,
      status: normalizedStatus,
      source: data.source || 'admin',
      deliveryDate: data.deliveryDate || deliveryDate,
      estimatedDelivery: deliveryDate,
      insumosDeducted: false
    });
    
    let docRef = doc(db, 'orders', saleData.code);
    try {
      await setDoc(docRef, saleData);
      console.log('✅ Document successfully added to sales collection:', docRef.id);

      // Save immutable Version 1 snapshot so initial order state is always preserved
      try {
        await addDoc(collection(db, 'orders', docRef.id, 'versions'), sanitize({
          orderId: docRef.id,
          version: 1,
          author: 'admin',
          actorName: resolvedCreateActor,
          comment: 'Cadastro inicial do pedido (versão original)',
          total: Number(saleData.total || 0),
          itemsCount: Array.isArray(saleData.items) ? saleData.items.length : 0,
          snapshot: {
            customerName: saleData.customerName || '',
            customerCpfCnpj: saleData.customerCpfCnpj || '',
            contact: saleData.contact || '',
            deliveryType: saleData.deliveryType || 'delivery',
            address: saleData.address || '',
            retiradaDate: saleData.retiradaDate || '',
            retiradaTime: saleData.retiradaTime || '',
            subtotal: Number(saleData.subtotal ?? saleData.productsTotal ?? 0),
            shippingCost: Number(saleData.shippingCost || 0),
            pickupFee: Number(saleData.pickupFee || 0),
            discount: Number(saleData.discount || 0),
            total: Number(saleData.total || 0),
            items: Array.isArray(saleData.items) ? saleData.items : [],
            observations: saleData.observations || '',
          },
          createdAt: serverTimestamp(),
        }));
      } catch (v1Err) {
        console.warn('Non-blocking Version 1 snapshot warning:', v1Err);
      }
      
      await createAuditLog('Pedidos', 'Criação', docRef.id, saleData.code, { newData: saleData }, saleData.companyId);
      
      // Auto-update Gift List items to 'presenteado' if they originated from a list
      if (data.items && Array.isArray(data.items)) {
        for (const item of data.items) {
          if (item.giftListCode && item.id) {
            try {
              await updateGiftListItemStatusByCode(item.giftListCode, item.id, 'presenteado', data.customerName || "Convidado");
            } catch (giftError) {
              console.error('Error auto-updating gift list item on checkout:', giftError);
            }
          }
        }
      }
    } catch (dbError) {
      console.error('❌ Firestore setDoc ERROR for path "orders":', dbError);
      throw dbError;
    }
    
    // Auto-register customer
    try {
      await handleCustomerOrder(saleData as Order);
    } catch (e) {
      console.warn('Non-blocking customer registration error:', e);
    }

    // Auto-register finance entry (Revenue) - Not created for investments (products used for marketing/partnership) or barter
    if (saleData.operationType !== 'investment') {
      try {
        const isPaid = data.paymentStatus === 'paid' || data.status === 'paid' || data.status === 'fully_paid';
        await addDoc(collection(db, 'finance'), sanitize({
          type: 'revenue',
          category: 'Venda de Produto',
          description: `Pedido ${saleData.code} - ${saleData.customerName}`,
          value: saleData.total,
          date: new Date().toISOString().split('T')[0],
          status: isPaid ? 'paid' : 'pending',
          companyId: saleData.companyId,
          orderId: docRef.id,
          marketplace: saleData.marketplace || '',
          marketplaceTax: saleData.marketplaceTax || 0,
          createdAt: serverTimestamp()
        }));
      } catch (e) {
        console.warn('Non-blocking finance registration error:', e);
      }
    } else {
      console.log(`ℹ️ Pedido de investimento #${saleData.code}: valor comercial de referência preservado sem geração automática de receita.`);
    }

    // Centralized stock reservation/deduction for newly created orders (never double-deducts)
    const orderDataForDeduction = { ...saleData, id: docRef.id } as Order;
    const consumeOnCreate = ['production', 'assembly', 'conferencing', 'packaging', 'ready', 'waiting_delivery_release', 'delivery', 'delivered'];
    const reserveOnCreate = ['novo pedido', 'approved', 'paid', 'fully_paid', 'waiting_production'];
    try {
      if (consumeOnCreate.includes(normalizedStatus)) {
        await deductStockForOrder(docRef.id, orderDataForDeduction);
      } else if (reserveOnCreate.includes(normalizedStatus)) {
        await reserveStockForOrder(docRef.id, orderDataForDeduction);
      }
    } catch (stockErr) {
      console.warn('Non-blocking stock reservation/deduction notice on order creation:', stockErr);
    }
    
    // Telegram Notification
    try {
      const baseUrl = window.location.origin;
      sendTelegramNotification('new_order', `🛒 NOVO PEDIDO\n\nPedido: #${saleData.code || docRef.id}\n\nCliente:\n${saleData.customerName || 'Não informado'}\n\nValor:\n${formatCurrency(saleData.total || 0)}\n\nPagamento:\n${resolvePaymentMethodLabelPT(saleData.paymentMethod, 'Não informado')}\n\nEntrega:\n${formatOrderDateBR(saleData.deliveryDate) || 'A combinar'}\n\nStatus:\n${resolveOrderStatusLabelPT(saleData.status)}\n\nAbrir Pedido:\n${baseUrl}/admin/pedidos/${docRef.id}`);
    } catch (e) {}

    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
};

function calculateDeliveryDate(startDate: Date, businessDays: number): string {
  let count = 0;
  let result = new Date(startDate);
  while (count < businessDays) {
    result.setDate(result.getDate() + 1);
    const day = result.getDay();
    if (day !== 0 && day !== 6) { // Skip Saturday (6) and Sunday (0)
      count++;
    }
  }
  return formatDate(result);
}

function formatDate(date: Date): string {
  const d = date.getDate().toString().padStart(2, '0');
  const m = (date.getMonth() + 1).toString().padStart(2, '0');
  const y = date.getFullYear();
  return `${d}/${m}/${y}`;
}

function generateKitOrderCode(): string {
  const random = Math.floor(10000 + Math.random() * 90000).toString();
  return `K${random}T`;
}

async function generateUniqueKitCode(): Promise<string> {
    while(true) {
        const code = generateKitOrderCode();
        const existing = await getOrderByCode(code);
        if (!existing) return code;
    }
}

function generateRandomNumericDigits(length: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(length);
    crypto.getRandomValues(arr);
    let out = '';
    for (let i = 0; i < length; i++) {
      out += (arr[i] % 10).toString();
    }
    return out;
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += Math.floor(Math.random() * 10).toString();
  }
  return out;
}

function generateTrackingToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
}

function generateOrderCode(companyId: CompanyId = OFFICIAL_COMPANY_ID): string {
  const prefixMap: Record<string, string> = {
    'pallyra': 'LP',
    'guennita': 'CG',
    'mimada': 'MS',
    'tuttymimo': 'TM',
    'madrinha': 'MD'
  };
  const prefix = prefixMap[companyId] || 'MD';
  return `${prefix}${generateRandomNumericDigits(7)}`;
}

async function generateUniqueOrderCode(companyId: CompanyId = OFFICIAL_COMPANY_ID): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const candidate = generateOrderCode(companyId);
    try {
      const existing = await getOrderByCode(candidate);
      if (!existing) return candidate;
    } catch {
      // Guest checkouts may not have list permission; doc ID check fallback still uses 10M space
      return candidate;
    }
  }
  return generateOrderCode(companyId);
}

export const findMatchingCustomer = async (orderData: Partial<Order>, _companyId?: string) => {
  const path = 'customers';
  
  // 1. Direct match by ID
  if (orderData.customerId) {
    const custRef = doc(db, path, orderData.customerId);
    const snap = await getDoc(custRef);
    if (snap.exists()) return snap;
  }

  // 2. Targeted search using identifiers across the unified customer base
  const orderEmail = orderData.customerEmail?.toLowerCase().trim();
  const orderCpf = normalizePhone(orderData.customerCpfCnpj);
  const orderPhone = normalizePhone(orderData.contact);

  const conditions = [];
  if (orderEmail) conditions.push(where('email', '==', orderEmail));
  if (orderCpf) conditions.push(where('cpfCnpj', '==', orderCpf));
  if (orderPhone) conditions.push(where('contact', '==', orderPhone));

  if (conditions.length > 0) {
    try {
      const identifierFilter = conditions.length === 1 ? conditions[0] : or(...conditions);
      const qGlobal = query(collection(db, path), identifierFilter);
      const snapGlobal = await getDocs(qGlobal);
      if (!snapGlobal.empty) return snapGlobal.docs[0];
    } catch (err) {
      console.warn("Failed targeted customer search, falling back to name match.", err);
    }
  }

  // 3. Last resort: Name match
  if (orderData.customerName) {
    const qNameGlobal = query(
      collection(db, path),
      where('name', '==', orderData.customerName)
    );
    const snapGlobal = await getDocs(qNameGlobal);
    if (!snapGlobal.empty) return snapGlobal.docs[0];
  }

  return null;
};

export const recalculateCustomerIndicators = async (customerRef: any, _companyId?: string) => {
  try {
    const custSnap = await getDoc(customerRef);
    if (!custSnap.exists()) return;
    const customerId = customerRef.id;
    const customer = custSnap.data() as Customer;

    const custPhone = normalizePhone(customer.contact);
    const custCpf = normalizePhone(customer.cpfCnpj);
    const custEmail = customer.email?.toLowerCase().trim();

    // 1. Optimized Query: Consolidated across all historical orders of this customer
    const conditions = [
      where('customerId', '==', customerId)
    ];

    if (custEmail) conditions.push(where('customerEmail', '==', custEmail));
    if (custPhone) conditions.push(where('contact', '==', custPhone));
    if (custCpf) conditions.push(where('customerCpfCnpj', '==', custCpf));

    const qOrders = conditions.length === 1
      ? query(collection(db, 'orders'), conditions[0])
      : query(collection(db, 'orders'), or(...conditions));

    const ordersSnap = await getDocs(qOrders);

    let totalSpent = 0;
    let ordersCount = 0;
    let hasMigration = false;
    const batch = writeBatch(db);

    for (const orderDoc of ordersSnap.docs) {
      const o = orderDoc.data() as Order;
      
      // Use centralized matching logic
      if (isOrderFromCustomer(o, { ...customer, id: customerId })) {
        // SILENT MIGRATION: Update order with customerId if missing
        if (!o.customerId) {
          batch.update(orderDoc.ref, { customerId });
          hasMigration = true;
        }

        const status = o.status ? normalizeStatus(o.status) : '';
        if (status !== 'cancelled' && status !== 'quote') {
          totalSpent += Number(o.total) || 0;
          ordersCount += 1;
        }
      }
    }

    if (hasMigration) {
      await batch.commit();
      console.log(`Silent migration completed for customer ${customer.name}: linked orders.`);
    }

    const ticketMedio = ordersCount > 0 ? totalSpent / ordersCount : 0;

    await updateDoc(customerRef, {
      totalSpent,
      ordersCount,
      ticketMedio
    });

    console.log(`Updated customer ${customer.name} indicators: totalSpent=${totalSpent}, ordersCount=${ordersCount}, ticketMedio=${ticketMedio}`);
  } catch (err) {
    console.error("Error recalculating customer indicators:", err);
  }
};

export const syncCustomerIndicatorsForOrder = async (
  orderData: Partial<Order>,
  companyId: string,
  previousOrderData?: Partial<Order>
) => {
  try {
    if (previousOrderData) {
      const prevCustomerDoc = await findMatchingCustomer(previousOrderData, companyId);
      if (prevCustomerDoc) {
        await recalculateCustomerIndicators(prevCustomerDoc.ref, companyId);
      }
    }

    let currentCustomerDoc = await findMatchingCustomer(orderData, companyId);

    if (!currentCustomerDoc) {
      if (orderData.customerName && companyId) {
        const customerCode = (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 10)).slice(0, 8).toUpperCase();
        const newCustomerData = sanitize({
          code: customerCode,
          name: orderData.customerName,
          contact: orderData.contact || 'S/C',
          cpfCnpj: orderData.customerCpfCnpj || '',
          totalSpent: 0,
          ordersCount: 0,
          companyId: companyId,
          createdAt: serverTimestamp(),
          birthDate: '',
          address: '',
          city: '',
          state: '',
          zipCode: ''
        });
        const docRef = await addDoc(collection(db, 'customers'), newCustomerData);
        currentCustomerDoc = { ref: docRef, data: () => newCustomerData } as any;

        try {
          sendTelegramNotification('new_client', `👤 NOVO CLIENTE\n\nNome:\n${orderData.customerName || 'Cliente sem nome'}\n\nContato:\n${orderData.contact || 'Não informado'}`);
        } catch(e){}
      }
    }

    if (currentCustomerDoc) {
      await recalculateCustomerIndicators(currentCustomerDoc.ref, companyId);
    }
  } catch (err) {
    console.error("Error syncing customer indicators for order:", err);
  }
};

const handleCustomerOrder = async (orderData: Order) => {
  try {
    await syncCustomerIndicatorsForOrder(orderData, orderData.companyId);
  } catch (err) {
    console.warn('Failed to register customer:', err);
  }
};

export const createPublicCheckoutOrder = async (payload: {
  companyId: CompanyId;
  customerName: string;
  customerCpfCnpj: string;
  contact: string;
  customerEmail?: string;
  items: CartItem[];
  deliveryType?: string;
  shippingCost?: number;
  discount?: number;
  address?: string;
  customerCep?: string;
  customerNumber?: string;
  customerNeighborhood?: string;
  customerCity?: string;
  customerState?: string;
  customerComplement?: string;
  isEmergency?: boolean;
  isWholesale?: boolean;
  deliveryDate?: string;
  retiradaDate?: string;
  retiradaTime?: string;
  pickupFee?: number;
  pickupHolidayName?: string;
  observations?: string;
  source?: string;
}) => {
  const resolvedCompanyId: CompanyId = OFFICIAL_COMPANY_ID;
  const orderCode = await generateUniqueOrderCode(resolvedCompanyId);
  const trackingToken = generateTrackingToken();
  const trackingLinkCreatedAt = new Date().toISOString();

  let subtotal = 0;
  const validatedItems = await Promise.all(
    (payload.items || []).map(async (item) => {
      const baseProductId = item.productId || (typeof item.id === 'string' ? item.id.split('_')[0] : item.id);
      const qty = Math.max(1, Number(item.quantity) || 1);
      let unitPrice = Number(item.baseUnitPrice ?? item.current_price ?? item.retail_price ?? 0);
      let productName = item.product_name || 'Produto';
      let officialInsumos = item.insumos || [];
      let appliedWholesaleTierLabel = item.appliedWholesaleTierLabel || '';
      let normalizedList = normalizePersonalizationList(item.personalizationList);

      let isService = isServiceProduct(item);
      let resolvedServiceGroups = isService
        ? normalizeServicePersonalizationGroups(item.servicePersonalizationGroups)
        : [];
      const resolvedCustomerSuppliedName = String(item.customerSuppliedProductName || '').trim();
      const resolvedCustomerSuppliedDesc = String(item.customerSuppliedProductDescription || '').trim();

      if (baseProductId) {
        try {
          const prodSnap = await getDoc(doc(db, 'products', baseProductId));
          if (prodSnap.exists()) {
            const prodData = prodSnap.data() as Product;
            productName = prodData.product_name || productName;
            officialInsumos = prodData.insumos || officialInsumos;
            isService = isServiceProduct(prodData, item);

            const minQty = getProductMinPurchaseQty(prodData);
            if (qty < minQty) {
              throw new Error(`A quantidade mínima de compra para "${productName}" é ${minQty} unidade(s).`);
            }

            const persConfig = getWholesalePersonalizationConfig(prodData);
            normalizedList = normalizePersonalizationList(item.personalizationList, persConfig.charLimit);
            const listCheck = validateItemPersonalizationList(prodData, qty, normalizedList);
            if (!listCheck.isValid) {
              throw new Error(`${productName}: ${listCheck.error || 'Personalização individual incompleta.'}`);
            }

            if (isService) {
              resolvedServiceGroups = normalizeServicePersonalizationGroups(item.servicePersonalizationGroups);
              const srvPricing = resolveServiceItemPricing({
                product: prodData,
                quantity: qty,
                servicePersonalizationGroups: resolvedServiceGroups,
                selectedVariations: item.selectedVariations,
                selectedVariationText: item.selectedVariation,
                enforceSelection: false,
              });
              appliedWholesaleTierLabel = srvPricing.baseContext.wholesaleTierLabel || '';
              if (srvPricing.unitPrice > 0 && unitPrice < srvPricing.unitPrice) {
                unitPrice = srvPricing.unitPrice;
              } else if (unitPrice <= 0) {
                unitPrice = srvPricing.unitPrice;
              }
            } else {
              const resolvedPricing = resolveProductUnitPriceForQty(prodData, qty);
              let calculated = resolvedPricing.unitPrice;
              appliedWholesaleTierLabel = resolvedPricing.tierLabel || '';

              if (item.selectedVariation && Array.isArray(prodData.variations)) {
                const pairs = String(item.selectedVariation).split(',').map((s) => s.trim());
                for (const pair of pairs) {
                  const colonIdx = pair.indexOf(':');
                  if (colonIdx > -1) {
                    const vName = pair.slice(0, colonIdx).trim();
                    const optName = pair.slice(colonIdx + 1).trim();
                    const vObj = prodData.variations.find((v) => v.name === vName);
                    const optObj = vObj?.options?.find((o) => o.name === optName);
                    if (optObj && typeof optObj.price === 'number') {
                      calculated += optObj.price;
                    }
                  }
                }
              }

              // Keep pre-computed variation/personalization adjustments if higher than base
              if (calculated > 0 && unitPrice < calculated) {
                unitPrice = calculated;
              } else if (unitPrice <= 0) {
                unitPrice = calculated;
              }
            }
          }
        } catch (err: any) {
          if (err?.message?.includes('quantidade mínima') || err?.message?.includes('Personalização') || err?.message?.includes('Preencha')) {
            throw err;
          }
          console.warn('Could not re-verify product via client SDK, using cart snapshot:', baseProductId, err);
        }
      }

      const totals = computeOrderItemTotals({
        ...item,
        quantity: qty,
        baseUnitPrice: unitPrice,
        retail_price: unitPrice,
        current_price: unitPrice,
      });
      subtotal += totals.totalItem;

      return sanitize({
        ...item,
        id: baseProductId || item.id,
        productId: baseProductId || item.productId || item.id,
        product_name: productName,
        ...(isService
          ? {
              type: 'servico' as const,
              isCustomerSuppliedService: true,
              customerSuppliedProductName: resolvedCustomerSuppliedName,
              customerSuppliedProductDescription: resolvedCustomerSuppliedDesc,
              servicePersonalizationGroups: resolvedServiceGroups,
            }
          : {}),
        baseUnitPrice: totals.baseUnitPrice,
        retail_price: totals.baseUnitPrice,
        current_price: totals.baseUnitPrice,
        addonsTotal: totals.addonsTotal,
        selectedAddons: totals.selectedAddons.length > 0 ? totals.selectedAddons : [],
        personalizationList: normalizedList,
        appliedWholesaleTierLabel,
        quantity: totals.itemQty,
        insumos: officialInsumos,
        totalItem: totals.totalItem,
      });
    })
  );

  const discountVal = Math.max(0, Number(payload.discount) || 0);
  const isPickup = payload.deliveryType === 'pickup' || payload.deliveryType === 'retirada';
  const shippingVal = isPickup
    ? 0
    : Math.max(0, Number(payload.shippingCost) || 0);
  const pickupEval = isPickup ? evaluatePickupDate(payload.retiradaDate || '') : null;
  const pickupFeeVal = isPickup
    ? (pickupEval?.isValidDate ? pickupEval.fee : Math.max(0, Number(payload.pickupFee) || 0))
    : 0;
  const pickupHolidayNameVal = isPickup
    ? (pickupEval?.holidayName || payload.pickupHolidayName || '')
    : '';
  const finalTotal = Math.max(0, subtotal - discountVal + shippingVal + pickupFeeVal);
  const estimatedDate = (isPickup && payload.retiradaDate) ? payload.retiradaDate : (payload.deliveryDate || calculateDeliveryDate(new Date(), 7));

  const orderDoc = sanitize({
    id: orderCode,
    code: orderCode,
    trackingToken,
    trackingLinkCreatedAt,
    companyId: resolvedCompanyId,
    customerName: payload.customerName,
    customerCpfCnpj: payload.customerCpfCnpj,
    contact: payload.contact,
    customerEmail: payload.customerEmail || '',
    items: validatedItems,
    productsTotal: subtotal,
    subtotal,
    discount: discountVal,
    total: finalTotal,
    status: 'waiting_payment',
    productionStage: 'aguardando_producao',
    deliveryStatus: 'pendente',
    deliveryType: isPickup ? 'retirada' : (payload.deliveryType || 'delivery'),
    shippingCost: shippingVal,
    pickupFee: pickupFeeVal,
    pickupHolidayName: pickupHolidayNameVal,
    address: payload.address || '',
    customerAddress: payload.address || '',
    customerCep: payload.customerCep || '',
    customerNumber: payload.customerNumber || '',
    customerNeighborhood: payload.customerNeighborhood || '',
    customerCity: payload.customerCity || '',
    customerState: payload.customerState || '',
    customerComplement: payload.customerComplement || '',
    retiradaDate: isPickup ? (payload.retiradaDate || '') : '',
    retiradaTime: isPickup ? (payload.retiradaTime || '') : '',
    isEmergency: Boolean(payload.isEmergency),
    isWholesale: Boolean(payload.isWholesale),
    deliveryDate: estimatedDate,
    paymentStatus: 'pending',
    paymentModality: 'full',
    paymentMode: 'full',
    hasSignal: false,
    signalValue: 0,
    fullPaymentConditionAccepted: true,
    paidAmount: 0,
    remainingValue: finalTotal,
    remainingAmount: finalTotal,
    source: payload.source || 'catalog',
    observations: payload.observations || '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(db, 'orders', orderCode), orderDoc);

  return {
    orderId: orderCode,
    code: orderCode,
    trackingToken,
    total: finalTotal,
    deliveryDate: estimatedDate,
  };
};

export const updateCheckoutOrderClient = async (orderId: string, updateData: Partial<Order>) => {
  await updateDoc(doc(db, 'orders', orderId), sanitize({
    ...updateData,
    updatedAt: serverTimestamp(),
  }));
};

export const syncCustomerFromCheckout = async (companyId: CompanyId, data: Partial<Customer>) => {
  const path = 'customers';
  try {
    if (!data.contact && !data.name) return;

    // Non-staff / guest checkouts cannot list `/customers` or write `audit_logs` per firestore.rules.
    // Create customer document safely when permitted (`allow create: if true;`), or query only when authenticated.
    if (auth.currentUser && data.contact) {
      try {
        const q = query(
          collection(db, path),
          where('contact', '==', data.contact),
          where('companyId', '==', companyId)
        );
        const snapshot = await getDocs(q);

        if (!snapshot.empty) {
          const customerDoc = snapshot.docs[0];
          const existingData = customerDoc.data();

          const updateData: any = {};
          if (data.name && !existingData.name) updateData.name = data.name;
          if (data.personType && !existingData.personType) updateData.personType = data.personType;
          if (data.legalName && !existingData.legalName) updateData.legalName = data.legalName;
          if (data.tradeName && !existingData.tradeName) updateData.tradeName = data.tradeName;
          if (data.responsibleName && !existingData.responsibleName) updateData.responsibleName = data.responsibleName;
          if (data.cpfCnpj && !existingData.cpfCnpj) updateData.cpfCnpj = data.cpfCnpj;
          if (data.email && !existingData.email) updateData.email = data.email;
          if (data.address && !existingData.address) updateData.address = data.address;
          if (data.city && !existingData.city) updateData.city = data.city;
          if (data.state && !existingData.state) updateData.state = data.state;
          if (data.zipCode && !existingData.zipCode) updateData.zipCode = data.zipCode;
          if (data.number && !existingData.number) updateData.number = data.number;
          if (data.neighborhood && !existingData.neighborhood) updateData.neighborhood = data.neighborhood;

          if (Object.keys(updateData).length > 0) {
            await updateDoc(customerDoc.ref, sanitize(updateData));
          }
          return;
        }
      } catch (lookupErr) {
        console.warn('Customer lookup skipped (non-staff permissions), creating record safely:', lookupErr);
      }
    }

    if (data.name) {
      const customerCode = Array.from({ length: 7 }, () => Math.floor(Math.random() * 10)).join('');
      const baseCustomer: any = {
        name: data.name,
        ...(data.personType ? { personType: data.personType } : {}),
        ...(data.legalName ? { legalName: data.legalName } : {}),
        ...(data.tradeName ? { tradeName: data.tradeName } : {}),
        ...(data.responsibleName ? { responsibleName: data.responsibleName } : {}),
        contact: data.contact || '',
        companyId: companyId,
        cpfCnpj: data.cpfCnpj || '',
        email: data.email || '',
        address: data.address || '',
        city: data.city || '',
        state: data.state || '',
        zipCode: data.zipCode || '',
        number: data.number || '',
        neighborhood: data.neighborhood || '',
        totalSpent: 0,
        ordersCount: 0,
        birthDate: '',
      };
      const addresses = normalizeCustomerAddresses(baseCustomer as Customer);
      const legacy = syncAddressesToLegacy(addresses);

      await addDoc(collection(db, path), sanitize({
        ...baseCustomer,
        ...legacy,
        addresses,
        code: customerCode,
        createdAt: serverTimestamp(),
      }));
    }
  } catch (error) {
    console.warn('Non-blocking customer sync warning from checkout:', error);
  }
};
export const addCustomer = async (data: Omit<Customer, 'id' | 'code' | 'createdAt'>, options?: { bypassCpfCheck?: boolean }) => {
  const effectiveCompanyId: CompanyId = OFFICIAL_COMPANY_ID;
  const settings = await getCrmSettings(effectiveCompanyId);
  
  if (!options?.bypassCpfCheck && settings.requireCpf && (!data.cpfCnpj || data.cpfCnpj.length < 11)) {
     throw new Error("CPF/CNPJ é obrigatório.");
  }
  
  if (settings.usePhoneId && data.contact) {
     const q = query(collection(db, 'customers'), where('contact', '==', data.contact), limit(1));
     const snap = await getDocs(q);
     if (!snap.empty) {
        // If checking phone ID, return existing customer ID instead of breaking
        return snap.docs[0].id;
     }
  }

  const path = 'customers';
  try {
    const customerCode = Array.from({ length: 7 }, () => Math.floor(Math.random() * 10)).join('');
    const addresses = normalizeCustomerAddresses(data as Customer);
    const legacy = syncAddressesToLegacy(addresses);
    
    const docRef = await addDoc(collection(db, path), sanitize({
      ...data,
      companyId: effectiveCompanyId,
      ...legacy,
      addresses,
      code: customerCode,
      createdAt: serverTimestamp(),
      totalSpent: data.totalSpent || 0,
      ordersCount: data.ordersCount || 0
    }));

    await createAuditLog('Clientes', 'Criação', docRef.id, data.name, { newData: data }, effectiveCompanyId);

    try {
      sendTelegramNotification('new_client', `👤 NOVO CLIENTE\n\nNome:\n${data.name || 'Cliente sem nome'}\n\nContato:\n${data.contact || 'Não informado'}`);
    } catch(e){}

    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
};

export const saveCustomer = async (data: Partial<Customer>, options?: { bypassCpfCheck?: boolean }) => {
  if (data.id) {
    await updateCustomer(data.id, data);
    return data.id;
  }

  // Check if a customer with the same email already exists in Firestore
  if (data.email) {
    try {
      const q = query(collection(db, 'customers'), where('email', '==', data.email.toLowerCase().trim()));
      const snap = await getDocs(q);
      if (!snap.empty) {
        const existingId = snap.docs[0].id;
        await updateCustomer(existingId, data);
        return existingId;
      }
    } catch (e) {
      console.warn('Could not check existing customer by email:', e);
    }
  }

  return addCustomer({
    name: data.name || 'Cliente',
    email: data.email ? data.email.toLowerCase().trim() : '',
    contact: data.contact || data.phone || '',
    phone: data.phone || data.contact || '',
    cpfCnpj: data.cpfCnpj || '',
    totalSpent: data.totalSpent || 0,
    ordersCount: data.ordersCount || 0,
    birthDate: data.birthDate || '',
    ...data,
    companyId: OFFICIAL_COMPANY_ID,
  } as any, options);
};

export const subscribeToCustomers = (callback: (customers: Customer[]) => void, companyId?: CompanyId) => {
  return customersMultiplexer.subscribe(callback, companyId, 'companyId');
};

export const updateCustomer = async (id: string, data: Partial<Customer>) => {
  const path = `customers/${id}`;
  
  let dataToUpdate = { ...data };
  if (dataToUpdate.addresses) {
    const legacy = syncAddressesToLegacy(dataToUpdate.addresses);
    dataToUpdate = { ...dataToUpdate, ...legacy };
  }
  
  const { id: _, ...dataWithoutId } = dataToUpdate as any;
  
  try {
    const custRef = doc(db, 'customers', id);
    const snap = await getDoc(custRef);
    const oldData = snap.exists() ? snap.data() : {};
    
    await updateDoc(custRef, sanitize(dataWithoutId));
    
    await createAuditLog(
      'Clientes', 
      'Alteração', 
      id, 
      (data.name || oldData.name || id), 
      { oldData: oldData, newData: { ...oldData, ...dataWithoutId } }, 
      (data.companyId || oldData.companyId)
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
};

export const deleteCustomer = async (id: string) => {
  const path = `customers/${id}`;
  try {
    const custRef = doc(db, 'customers', id);
    const snap = await getDoc(custRef);
    const oldData = snap.exists() ? snap.data() : {};
    
    // Delete related memories to prevent orphans
    const memoriesQuery = query(collection(db, 'memories'), where('customerId', '==', id));
    const memoriesSnap = await getDocs(memoriesQuery);
    
    if (!memoriesSnap.empty) {
      const batch = writeBatch(db);
      memoriesSnap.docs.forEach((memoryDoc) => {
        batch.delete(memoryDoc.ref);
      });
      await batch.commit();
    }
    
    await deleteDoc(custRef);
    
    await createAuditLog('Clientes', 'Exclusão Lógica', id, (oldData.name || id), { oldData: oldData }, oldData.companyId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
};

export const subscribeToFinance = (callback: (entries: FinanceEntry[]) => void, _companyId?: CompanyId) => {
  const q = query(collection(db, 'finance'), limit(500));
    
  return onSnapshot(q, (snapshot) => {
    const raw = snapshot.docs
      .map(doc => ({ id: doc.id, ...doc.data() } as FinanceEntry))
      .filter(item => isOfficialOperationRecord(item));
    callback(raw);
  }, (error) => handleFirestoreError(error, OperationType.LIST, 'finance', false));
};

export const createFinanceEntry = async (data: Omit<FinanceEntry, 'id'>) => {
  const path = 'finance';
  const resolvedCompanyId = OFFICIAL_COMPANY_ID;
  try {
    const docRef = await addDoc(collection(db, 'finance'), sanitize({
      ...data,
      companyId: resolvedCompanyId,
      createdAt: serverTimestamp()
    }));
    await createAuditLog('Financeiro', 'Criação', docRef.id, `Lançamento ${docRef.id} - ${data.description}`, { newData: { ...data, companyId: resolvedCompanyId } }, resolvedCompanyId);
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
};

export const deleteFinanceEntry = async (id: string, companyId?: CompanyId) => {
  const path = `finance/${id}`;
  try {
    const finRef = doc(db, 'finance', id);
    const snap = await getDoc(finRef);
    const oldData = snap.exists() ? snap.data() : {};
    
    await deleteDoc(finRef);
    await createAuditLog('Financeiro', 'Exclusão Lógica', id, `Lançamento ${id}`, { oldData: oldData }, companyId || (oldData as any).companyId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
};

export const updateFinanceEntry = async (id: string, data: Partial<FinanceEntry>) => {
  const path = `finance/${id}`;
  try {
    const finRef = doc(db, 'finance', id);
    const snap = await getDoc(finRef);
    const oldData = snap.exists() ? snap.data() : {};
    
    await updateDoc(finRef, sanitize(data));
    
    await createAuditLog('Financeiro', 'Alteração', id, `Lançamento ${id}`, { oldData: oldData, newData: { ...oldData, ...data } }, (data.companyId || (oldData as any).companyId));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
};

export const getOrderByCode = async (code: string): Promise<Order | null> => {
  try {
    const rawCode = String(code || '').trim();
    if (!rawCode) return null;
    const uppercaseCode = rawCode.toUpperCase();

    // 1. Direct document lookup by exact ID first, then uppercase ID
    const candidates = rawCode === uppercaseCode ? [rawCode] : [rawCode, uppercaseCode];
    for (const candidateId of candidates) {
      try {
        const docSnap = await getDoc(doc(db, 'orders', candidateId));
        if (docSnap.exists()) {
          const orderData = docSnap.data() as any;
          if (orderData.status) {
            orderData.status = normalizeStatus(orderData.status);
          }
          return { id: docSnap.id, ...orderData } as Order;
        }
      } catch {
        // Guest users cannot call `getDoc` on orders due to `allow get` rules; continue to `code` query
      }
    }

    // 2. Public query by order code (permitted by firestore.rules: `"code" in request.query.filters`)
    try {
      const q = query(collection(db, 'orders'), where('code', '==', uppercaseCode), limit(1));
      const snap = await getDocs(q);
      if (!snap.empty) {
        const docSnap = snap.docs[0];
        const orderData = docSnap.data() as any;
        if (orderData.status) {
          orderData.status = normalizeStatus(orderData.status);
        }
        return { id: docSnap.id, ...orderData } as Order;
      }
    } catch (queryErr) {
      console.warn('getOrderByCode query failed:', queryErr);
    }

    // 3. Backend API fallback (for mixed-case doc IDs reopened by non-staff clients)
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(rawCode)}`, {
        headers: await getAdminAuthHeaders(false),
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.success && json?.order) {
          const orderData = json.order as any;
          if (orderData.status) {
            orderData.status = normalizeStatus(orderData.status);
          }
          return orderData as Order;
        }
      }
    } catch (apiErr) {
      console.warn('getOrderByCode API fallback failed:', apiErr);
    }

    return null;
  } catch (error: any) {
    console.error('getOrderByCode error:', error);
    return null;
  }
};

const settingsCacheMap = new Map<string, { data: any; expiresAt: number }>();
const settingsInflightMap = new Map<string, Promise<any>>();
const publicSettingsCacheMap = new Map<string, { data: any; expiresAt: number }>();
const publicSettingsInflightMap = new Map<string, Promise<any>>();
let cachedAllSettings: Record<string, SiteSettings> | null = null;
let cachedAllPublicSettings: Record<string, SiteSettings> | null = null;
const allSettingsSubscribers = new Set<(settings: Record<string, SiteSettings>) => void>();
const allPublicSettingsSubscribers = new Set<(settings: Record<string, SiteSettings>) => void>();
let unsubAllSettings: (() => void) | null = null;
let unsubAllPublicSettings: (() => void) | null = null;
let serverPublicSettingsInflight: Promise<Record<string, SiteSettings>> | null = null;
const SETTINGS_TTL_MS = 60_000;

const fetchPublicSettingsFromServer = async (): Promise<Record<string, SiteSettings>> => {
  if (serverPublicSettingsInflight) return serverPublicSettingsInflight;
  serverPublicSettingsInflight = (async () => {
    try {
      const res = await fetch('/api/public/settings');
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

export const hydrateAllSettingsCache = (settingsMap: Record<string, any>) => {
  if (!settingsMap || typeof settingsMap !== 'object') return;
  const adminMap: Record<string, SiteSettings> = {};
  const publicMap: Record<string, SiteSettings> = {};
  const expiresAt = Date.now() + SETTINGS_TTL_MS;
  Object.entries(settingsMap).forEach(([key, val]) => {
    const adminClean = stripSecretSettings(val) as SiteSettings;
    const publicClean = pickPublicSiteSettings(val, key) as SiteSettings;
    adminMap[key] = adminClean;
    publicMap[key] = publicClean;
    settingsCacheMap.set(`site_${key}`, { data: adminClean, expiresAt });
    publicSettingsCacheMap.set(`pub_${key}`, { data: publicClean, expiresAt });
  });
  cachedAllSettings = { ...(cachedAllSettings || {}), ...adminMap };
  cachedAllPublicSettings = { ...(cachedAllPublicSettings || {}), ...publicMap };
};

/**
 * Public-safe site settings loader for storefront, visual identity, and checkout.
 * Reads strictly from `public_settings` or sanitized `/api/public/settings` — never exposes secrets or private admin data.
 */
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
      const docSnap = await getDoc(doc(db, 'public_settings', companyId));
      if (docSnap.exists()) {
        const result = pickPublicSiteSettings({ id: docSnap.id, ...docSnap.data() }, docSnap.id) as SiteSettings;
        publicSettingsCacheMap.set(cacheKey, { data: result, expiresAt: Date.now() + SETTINGS_TTL_MS });
        return result;
      }
      const serverMap = await fetchPublicSettingsFromServer();
      const serverResult = serverMap[companyId] || null;
      publicSettingsCacheMap.set(cacheKey, { data: serverResult, expiresAt: Date.now() + SETTINGS_TTL_MS });
      return serverResult;
    } catch {
      const serverMap = await fetchPublicSettingsFromServer();
      return serverMap[companyId] || null;
    } finally {
      publicSettingsInflightMap.delete(cacheKey);
    }
  })();

  publicSettingsInflightMap.set(cacheKey, req);
  return req;
};

/**
 * Public-safe global settings loader for storefront and checkout.
 */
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
      const docSnap = await getDoc(doc(db, 'public_settings', 'global'));
      if (docSnap.exists()) {
        const result = pickPublicSiteSettings({ id: docSnap.id, ...docSnap.data() }, docSnap.id);
        publicSettingsCacheMap.set(cacheKey, { data: result, expiresAt: Date.now() + SETTINGS_TTL_MS });
        return result;
      }
      const serverMap = await fetchPublicSettingsFromServer();
      const serverResult = serverMap['global'] || null;
      publicSettingsCacheMap.set(cacheKey, { data: serverResult, expiresAt: Date.now() + SETTINGS_TTL_MS });
      return serverResult;
    } catch {
      const serverMap = await fetchPublicSettingsFromServer();
      return serverMap['global'] || null;
    } finally {
      publicSettingsInflightMap.delete(cacheKey);
    }
  })();

  publicSettingsInflightMap.set(cacheKey, req);
  return req;
};

/**
 * Admin-only site settings loader (`settings/{companyId}`), stripped of any legacy secret keys.
 */
export const getAdminSiteSettings = async (companyId: CompanyId): Promise<SiteSettings | null> => {
  if (cachedAllSettings && cachedAllSettings[companyId]) {
    return cachedAllSettings[companyId];
  }
  const cacheKey = `site_${companyId}`;
  const cached = settingsCacheMap.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const inflight = settingsInflightMap.get(cacheKey);
  if (inflight) return inflight;

  const req = (async () => {
    try {
      const docSnap = await getDoc(doc(db, 'settings', companyId));
      const result = docSnap.exists()
        ? (stripSecretSettings({ id: docSnap.id, ...docSnap.data() }) as SiteSettings)
        : null;
      settingsCacheMap.set(cacheKey, { data: result, expiresAt: Date.now() + SETTINGS_TTL_MS });
      return result;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `settings/${companyId}`, false);
      return null;
    } finally {
      settingsInflightMap.delete(cacheKey);
    }
  })();

  settingsInflightMap.set(cacheKey, req);
  return req;
};

/**
 * Admin-only global settings loader (`settings/global`), stripped of any legacy secret keys.
 */
export const getAdminGlobalSettings = async (): Promise<any> => {
  if (cachedAllSettings && (cachedAllSettings as any)['global']) {
    return (cachedAllSettings as any)['global'];
  }
  const cacheKey = 'site_global';
  const cached = settingsCacheMap.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const inflight = settingsInflightMap.get(cacheKey);
  if (inflight) return inflight;

  const req = (async () => {
    try {
      const docSnap = await getDoc(doc(db, 'settings', 'global'));
      const result = docSnap.exists()
        ? stripSecretSettings({ id: docSnap.id, ...docSnap.data() })
        : null;
      settingsCacheMap.set(cacheKey, { data: result, expiresAt: Date.now() + SETTINGS_TTL_MS });
      return result;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, 'settings/global', false);
      return null;
    } finally {
      settingsInflightMap.delete(cacheKey);
    }
  })();

  settingsInflightMap.set(cacheKey, req);
  return req;
};

export const invalidateGlobalSettingsCache = () => {
  settingsCacheMap.delete('site_global');
  publicSettingsCacheMap.delete('pub_global');
  if (cachedAllSettings && 'global' in (cachedAllSettings as any)) {
    const next = { ...(cachedAllSettings as any) };
    delete next.global;
    cachedAllSettings = next;
  }
  if (cachedAllPublicSettings && 'global' in (cachedAllPublicSettings as any)) {
    const nextPub = { ...(cachedAllPublicSettings as any) };
    delete nextPub.global;
    cachedAllPublicSettings = nextPub;
  }
};

const syncPublicSettingsDoc = async (settingId: string, fullMergedSource: Record<string, any>) => {
  try {
    const publicPayload = sanitize(pickPublicSiteSettings(fullMergedSource, settingId));
    await setDoc(doc(db, 'public_settings', settingId), publicPayload, { merge: true });
    publicSettingsCacheMap.set(`pub_${settingId}`, {
      data: publicPayload,
      expiresAt: Date.now() + SETTINGS_TTL_MS,
    });
    if (cachedAllPublicSettings) {
      cachedAllPublicSettings = { ...cachedAllPublicSettings, [settingId]: publicPayload as SiteSettings };
    }
  } catch (err) {
    console.warn(`[settings] Falha não-crítica ao sincronizar public_settings/${settingId}:`, err);
  }
};

const buildSecretPurgeFields = (existingData: Record<string, any>): Record<string, any> => {
  const deletes: Record<string, any> = {};
  for (const key of Object.keys(existingData || {})) {
    if (isForbiddenSecretSettingKey(key)) {
      deletes[key] = deleteField();
    }
  }
  return deletes;
};

export const saveGlobalSettings = async (data: any) => {
  try {
    const settingsRef = doc(db, 'settings', 'global');
    const snap = await getDoc(settingsRef);
    const oldData = snap.exists() ? snap.data() : {};
    const cleanIncoming = sanitize(stripSecretSettings(data));
    const secretDeletes = buildSecretPurgeFields(oldData);

    await setDoc(settingsRef, { ...cleanIncoming, ...secretDeletes }, { merge: true });
    await syncPublicSettingsDoc('global', { ...stripSecretSettings(oldData), ...cleanIncoming });
    invalidateGlobalSettingsCache();

    await createAuditLog(
      'Configurações',
      'Alteração',
      'global',
      'Configurações Globais',
      {
        oldData: redactSettingsSecrets(oldData),
        newData: redactSettingsSecrets(cleanIncoming),
      }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/global', false);
  }
};

export const saveThermalPixQrConfig = async (
  patch: Partial<Pick<
    SiteSettings,
    | 'pix_thermal_qr_url'
    | 'pix_thermal_qr_storage_path'
    | 'pix_thermal_qr_enabled'
    | 'pix_thermal_qr_merchant_name'
    | 'pix_thermal_qr_merchant_city'
    | 'pix_thermal_qr_txid'
    | 'pix_thermal_qr_payload_hash'
    | 'pix_thermal_qr_verified_at'
    | 'pix_thermal_qr_verified_by'
    | 'pix_thermal_qr_updated_at'
    | 'pix_thermal_qr_updated_by'
  >>,
  auditActionLabel: 'Alteração' | 'Exclusão' | 'Criação',
  auditReason: string
) => {
  const settingsRef = doc(db, 'settings', 'global');
  const snap = await getDoc(settingsRef);
  const fullOld = snap.exists() ? snap.data() : {};

  // Snapshot ONLY the thermal PIX QR fields (never tokens, keys, or bank secrets)
  const trackedKeys = [
    'pix_thermal_qr_url',
    'pix_thermal_qr_storage_path',
    'pix_thermal_qr_enabled',
    'pix_thermal_qr_merchant_name',
    'pix_thermal_qr_merchant_city',
    'pix_thermal_qr_txid',
    'pix_thermal_qr_payload_hash',
    'pix_thermal_qr_verified_at',
    'pix_thermal_qr_verified_by',
    'pix_thermal_qr_updated_at',
    'pix_thermal_qr_updated_by',
  ] as const;

  const oldSubset: Record<string, any> = {};
  for (const k of trackedKeys) {
    if (k in fullOld) oldSubset[k] = fullOld[k];
  }

  const sanitizedPatch = sanitize(patch);
  const secretDeletes = buildSecretPurgeFields(fullOld);
  await setDoc(settingsRef, { ...sanitizedPatch, ...secretDeletes }, { merge: true });
  invalidateGlobalSettingsCache();

  await createAuditLog(
    'Configurações',
    auditActionLabel,
    'pix_thermal_qr',
    'QR Code PIX — Impressão Térmica',
    {
      oldData: oldSubset,
      newData: sanitizedPatch,
      details: { action: auditReason },
    }
  );
};

export const getCrmSettings = async (companyId: CompanyId = OFFICIAL_COMPANY_ID): Promise<CrmSettings> => {
  const targetId: CompanyId = preserveOrDefaultCompanyId(companyId);
  const fallback: CrmSettings = {
    companyId: targetId,
    usePhoneId: true,
    requireCpf: false,
    alertIncomplete: true,
    allowEditCheckout: false
  };

  const cacheKey = `crm_${targetId}`;
  const cached = settingsCacheMap.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const inflight = settingsInflightMap.get(cacheKey);
  if (inflight) return inflight;

  const req = (async () => {
    try {
      const docSnap = await getDoc(doc(db, 'crmSettings', targetId));
      if (docSnap.exists()) {
        const result = { id: docSnap.id, ...docSnap.data() } as CrmSettings;
        settingsCacheMap.set(cacheKey, { data: result, expiresAt: Date.now() + SETTINGS_TTL_MS });
        return result;
      }
      // Compatibility fallback for legacy pallyra CRM settings if madrinha doc is not yet written
      if (targetId === OFFICIAL_COMPANY_ID) {
        const legacySnap = await getDoc(doc(db, 'crmSettings', 'pallyra'));
        if (legacySnap.exists()) {
          const result = { id: OFFICIAL_COMPANY_ID, ...legacySnap.data(), companyId: OFFICIAL_COMPANY_ID } as CrmSettings;
          settingsCacheMap.set(cacheKey, { data: result, expiresAt: Date.now() + SETTINGS_TTL_MS });
          return result;
        }
      }
      settingsCacheMap.set(cacheKey, { data: fallback, expiresAt: Date.now() + SETTINGS_TTL_MS });
      return fallback;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `crmSettings/${targetId}`, false);
      return fallback;
    } finally {
      settingsInflightMap.delete(cacheKey);
    }
  })();

  settingsInflightMap.set(cacheKey, req);
  return req;
};

export const saveCrmSettings = async (companyId: CompanyId, settings: CrmSettings): Promise<void> => {
  try {
    await setDoc(doc(db, 'crmSettings', companyId), settings, { merge: true });
    settingsCacheMap.delete(`crm_${companyId}`);
    await createAuditLog('Clientes', 'Atualização', companyId, 'Atualização de configurações de CRM', { details: settings });
  } catch (error) {
    console.error('Error saving CRM settings:', error);
    throw error;
  }
};

export const saveSiteSettings = async (companyId: CompanyId, data: Partial<SiteSettings>) => {
  try {
    const settingsRef = doc(db, 'settings', companyId);
    const snap = await getDoc(settingsRef);
    const oldData = snap.exists() ? snap.data() : {};
    const cleanIncoming = sanitize(stripSecretSettings(data));
    const secretDeletes = buildSecretPurgeFields(oldData);

    await setDoc(settingsRef, { ...cleanIncoming, ...secretDeletes }, { merge: true });
    await syncPublicSettingsDoc(companyId, { ...stripSecretSettings(oldData), ...cleanIncoming });
    settingsCacheMap.delete(`site_${companyId}`);

    await createAuditLog(
      'Configurações',
      'Alteração',
      companyId,
      `Configurações ${companyId}`,
      {
        oldData: redactSettingsSecrets(oldData),
        newData: redactSettingsSecrets(cleanIncoming),
      },
      companyId
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `settings/${companyId}`);
  }
};

export const subscribeToTelegramLogs = (callback: (logs: any[]) => void) => {
  const path = 'telegram_logs';
  const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(20));
  return onSnapshot(q, (snapshot) => {
    callback(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
  }, (error) => handleFirestoreError(error, OperationType.LIST, path, false));
};

export const getSystemNotificationsConfig = async (): Promise<any> => {
  const cacheKey = 'sys_notifications_settings';
  const cached = settingsCacheMap.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const inflight = settingsInflightMap.get(cacheKey);
  if (inflight) return inflight;

  const req = (async () => {
    try {
      const docSnap = await getDoc(doc(db, 'system_notifications', 'settings'));
      const result = docSnap.exists() ? { id: docSnap.id, ...docSnap.data() } : null;
      settingsCacheMap.set(cacheKey, { data: result, expiresAt: Date.now() + SETTINGS_TTL_MS });
      return result;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, 'system_notifications/settings', false);
      return null;
    } finally {
      settingsInflightMap.delete(cacheKey);
    }
  })();

  settingsInflightMap.set(cacheKey, req);
  return req;
};

export const saveSystemNotificationsConfig = async (data: any) => {
  try {
    const docRef = doc(db, 'system_notifications', 'settings');
    const updateData = sanitize({
      ...data,
      updated_at: new Date().toISOString()
    });
    if (!data.created_at) {
      const docSnap = await getDoc(docRef);
      if (!docSnap.exists()) {
        updateData.created_at = new Date().toISOString();
      }
    }
    await setDoc(docRef, updateData, { merge: true });
    settingsCacheMap.delete('sys_notifications_settings');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'system_notifications/settings', false);
  }
};

export const updateCompanyLogo = async (companyId: CompanyId, logoUrl: string | null) => {
  return saveSiteSettings(companyId, { store_logo: logoUrl });
};

export const deleteCompanyLogo = async (companyId: CompanyId) => {
  return saveSiteSettings(companyId, { store_logo: null });
};

/**
 * Public-safe real-time listener for storefront & checkout settings (`public_settings`).
 * Falls back to sanitized `/api/public/settings` when `public_settings` has not yet been seeded.
 */
export const subscribeToAllSettings = (callback: (settings: Record<string, SiteSettings>) => void) => {
  allPublicSettingsSubscribers.add(callback);
  if (cachedAllPublicSettings !== null) {
    callback(cachedAllPublicSettings);
  }
  if (!unsubAllPublicSettings) {
    const path = 'public_settings';
    void fetchPublicSettingsFromServer().then((serverMap) => {
      if (Object.keys(serverMap).length > 0 && (!cachedAllPublicSettings || Object.keys(cachedAllPublicSettings).length === 0)) {
        cachedAllPublicSettings = serverMap;
        allPublicSettingsSubscribers.forEach((cb) => {
          try {
            cb(serverMap);
          } catch (e) {
            console.error('Error notifying public settings subscriber:', e);
          }
        });
      }
    });

    unsubAllPublicSettings = onSnapshot(query(collection(db, path), limit(50)), (snapshot) => {
      if (snapshot.empty) {
        void fetchPublicSettingsFromServer().then((serverMap) => {
          if (Object.keys(serverMap).length > 0) {
            cachedAllPublicSettings = serverMap;
            allPublicSettingsSubscribers.forEach((cb) => {
              try {
                cb(serverMap);
              } catch (e) {
                console.error('Error notifying public settings subscriber:', e);
              }
            });
          }
        });
        return;
      }
      const results: Record<string, SiteSettings> = {};
      snapshot.docs.forEach((d) => {
        results[d.id] = pickPublicSiteSettings({ id: d.id, ...d.data() }, d.id) as SiteSettings;
      });
      cachedAllPublicSettings = results;
      allPublicSettingsSubscribers.forEach((cb) => {
        try {
          cb(results);
        } catch (e) {
          console.error('Error notifying public settings subscriber:', e);
        }
      });
    }, () => {
      void fetchPublicSettingsFromServer().then((serverMap) => {
        if (Object.keys(serverMap).length > 0) {
          cachedAllPublicSettings = serverMap;
          allPublicSettingsSubscribers.forEach((cb) => {
            try {
              cb(serverMap);
            } catch (e) {
              console.error('Error notifying public settings subscriber:', e);
            }
          });
        }
      });
    });
  }
  return () => {
    allPublicSettingsSubscribers.delete(callback);
  };
};

/**
 * Admin-only real-time listener (`settings`), stripped of any legacy secret fields.
 */
export const subscribeToAllAdminSettings = (callback: (settings: Record<string, SiteSettings>) => void) => {
  allSettingsSubscribers.add(callback);
  if (cachedAllSettings !== null) {
    callback(cachedAllSettings);
  }
  if (!unsubAllSettings) {
    const path = 'settings';
    unsubAllSettings = onSnapshot(query(collection(db, path), limit(50)), (snapshot) => {
      const results: Record<string, SiteSettings> = {};
      snapshot.docs.forEach((d) => {
        results[d.id] = stripSecretSettings({ id: d.id, ...d.data() }) as SiteSettings;
      });
      cachedAllSettings = results;
      allSettingsSubscribers.forEach((cb) => {
        try {
          cb(results);
        } catch (e) {
          console.error('Error notifying admin settings subscriber:', e);
        }
      });
    }, (error) => handleFirestoreError(error, OperationType.LIST, path, false));
  }
  return () => {
    allSettingsSubscribers.delete(callback);
  };
};

export const saveAppConfig = async (data: Partial<AppConfig>) => {
  const path = 'appConfig/main';
  try {
    const cleanData = sanitize(stripSecretSettings(data as Record<string, any>));
    await setDoc(doc(db, 'appConfig', 'main'), cleanData, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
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
    const path = 'appConfig/main';
    unsubAppConfig = onSnapshot(doc(db, 'appConfig', 'main'), (snapshot) => {
      const cfg = snapshot.exists() ? (snapshot.data() as AppConfig) : ({} as AppConfig);
      cachedAppConfig = cfg;
      appConfigSubscribers.forEach(cb => {
        try {
          cb(cfg);
        } catch (e) {
          console.error('Error notifying appConfig subscriber:', e);
        }
      });
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, path, false);
      if (cachedAppConfig === null) {
        cachedAppConfig = {} as AppConfig;
      }
      callback(cachedAppConfig);
    });
  }
  return () => {
    appConfigSubscribers.delete(callback);
  };
};

export const saveGiftList = async (list: { code: string; items: Product[]; companyId: string }) => {
  const path = 'giftLists';
  try {
    const payload = sanitize({
      ...list,
      createdAt: serverTimestamp()
    });
    await setDoc(doc(db, path, list.code), payload);
    return true;
  } catch (error) {
    console.error('Failed to save gift list:', error);
    handleFirestoreError(error, OperationType.WRITE, path);
    return false;
  }
};

export const updateGiftListItemStatusByCode = async (
  code: string,
  itemId: string,
  status: 'disponivel' | 'reservado' | 'presenteado',
  name?: string
) => {
  const path = `giftLists/${code}`;
  try {
    const docRef = doc(db, 'giftLists', code);
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      const data = docSnap.data();
      const updatedItems = (data.items || []).map((item: any) => {
        if (item.id === itemId) {
          return {
            ...item,
            status,
            reservedBy: status === 'reservado' ? (name || null) : (status === 'disponivel' ? null : (item.reservedBy || null)),
            giftedBy: status === 'presenteado' ? (name || null) : (status === 'disponivel' ? null : (item.giftedBy || null))
          };
        }
        return item;
      });
      await updateDoc(docRef, { items: updatedItems });
      return true;
    }
    return false;
  } catch (error) {
    console.error('Failed to update gift list item:', error);
    handleFirestoreError(error, OperationType.UPDATE, path);
    return false;
  }
};

export const getGiftList = async (code: string) => {
  const path = `giftLists/${code}`;
  try {
    const docSnap = await getDoc(doc(db, 'giftLists', code));
    if (docSnap.exists()) {
      const data = docSnap.data();
      // Check if list is older than 60 days
      if (data.createdAt) {
        let createdAt: Date;
        if (data.createdAt.toDate && typeof data.createdAt.toDate === 'function') {
           createdAt = data.createdAt.toDate();
        } else if (data.createdAt.seconds) {
           createdAt = new Date(data.createdAt.seconds * 1000);
        } else if (data.createdAt instanceof Date) {
           createdAt = data.createdAt;
        } else {
           createdAt = new Date(data.createdAt);
        }
        
        const now = new Date();
        const diffInMs = now.getTime() - createdAt.getTime();
        const sixtyDaysInMs = 60 * 24 * 60 * 60 * 1000;
        if (diffInMs > sixtyDaysInMs) {
          return null; // Expired
        }
      }
      return data;
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return null;
  }
};

export const getCustomerByCpf = async (cpf: string, _companyId?: string): Promise<Customer | null> => {
  try {
    const res = await fetch(`/api/data/customer-by-cpf?cpf=${encodeURIComponent(cpf)}`, {
      headers: await getAdminAuthHeaders(false),
    });
    const data = await res.json();
    if (data.success && data.customer) {
      return data.customer;
    }
  } catch (error) {
    console.error('API fetch failed, trying local fallback...', error);
  }

  // Fallback to local logic if API fails or not found (for admins)
  if (customersMultiplexer.hasCache()) {
    const cached = customersMultiplexer.getCache();
    const found = cached.find(c => c.cpfCnpj === cpf && isOfficialOperationRecord(c));
    if (found) return found;
  }
  try {
    const q = query(
      collection(db, 'customers'),
      where('cpfCnpj', '==', cpf)
    );
    const snap = await getDocs(q);
    if (!snap.empty) {
      const match = snap.docs.find(d => isOfficialOperationRecord(d.data()));
      if (match) return match.data() as Customer;
    }
  } catch (error) {
    console.error('Error fetching customer by CPF:', error);
  }
  return null;
};

export const getGiftListWithStatus = async (code: string): Promise<{ data: any | null, status: 'found' | 'expired' | 'not_found' }> => {
  const path = `giftLists/${code}`;
  try {
    const docSnap = await getDoc(doc(db, 'giftLists', code));
    if (docSnap.exists()) {
      const data = docSnap.data();
      // Check if list is older than 60 days
      if (data.createdAt) {
        let createdAt: Date;
        if (data.createdAt.toDate && typeof data.createdAt.toDate === 'function') {
           createdAt = data.createdAt.toDate();
        } else if (data.createdAt.seconds) {
           createdAt = new Date(data.createdAt.seconds * 1000);
        } else if (data.createdAt instanceof Date) {
           createdAt = data.createdAt;
        } else {
           createdAt = new Date(data.createdAt);
        }
        
        const now = new Date();
        const diffInMs = now.getTime() - createdAt.getTime();
        const sixtyDaysInMs = 60 * 24 * 60 * 60 * 1000;
        if (diffInMs > sixtyDaysInMs) {
          return { data: null, status: 'expired' };
        }
      }
      return { data, status: 'found' };
    }
    return { data: null, status: 'not_found' };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return { data: null, status: 'not_found' };
  }
};

export const subscribeToGiftLists = (callback: (lists: any[]) => void, _companyId?: string) => {
  const path = 'giftLists';
  const q = query(collection(db, path), limit(200));

  return onSnapshot(q, (snapshot) => {
    const lists = snapshot.docs
      .map(doc => ({ id: doc.id, ...doc.data() }))
      .filter(item => isOfficialOperationRecord(item));
    // Sort in memory if needed
    const sorted = [...lists].sort((a: any, b: any) => {
      const timeA = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
      const timeB = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
      return timeB - timeA;
    });
    callback(sorted);
  }, (error) => handleFirestoreError(error, OperationType.GET, path, false));
};

export const subscribeToSales = (callback: (sales: any[]) => void, companyId?: CompanyId) => {
  return salesMultiplexer.subscribe(callback, companyId, 'companyId');
};

export const subscribeToProducts = (callback: (products: Product[]) => void, companyId?: CompanyId) => {
  return productsMultiplexer.subscribe(callback, companyId, 'company');
};

export const addSuggestion = async (_companyId: CompanyId | undefined, message: string) => {
  const path = 'suggestions';
  try {
    await addDoc(collection(db, path), sanitize({
      companyId: OFFICIAL_COMPANY_ID,
      message,
      createdAt: serverTimestamp(),
      read: false
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
};

export const subscribeToSuggestions = (callback: (suggestions: any[]) => void, _companyId?: CompanyId) => {
  const path = 'suggestions';
  const q = query(collection(db, path), limit(200));

  return onSnapshot(q, (snapshot) => {
    callback(
      snapshot.docs
        .map(doc => ({ id: doc.id, ...doc.data() }))
        .filter(item => isOfficialOperationRecord(item))
    );
  }, (error) => {
    handleFirestoreError(error, OperationType.GET, path, false);
  });
};

export const markSuggestionAsRead = async (id: string) => {
  await updateDoc(doc(db, 'suggestions', id), { read: true });
};

export const addFeedback = async (name: string, text: string, stars: number, status: 'pending' | 'approved' = 'approved') => {
  const path = 'feedbacks';
  try {
    await addDoc(collection(db, path), sanitize({
      name,
      text,
      stars,
      status,
      createdAt: serverTimestamp()
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
};

export const updateFeedbackStatus = async (id: string, status: 'pending' | 'approved') => {
  const path = `feedbacks/${id}`;
  try {
    await updateDoc(doc(db, 'feedbacks', id), { status });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
};

export const deleteFeedback = async (id: string) => {
  const path = `feedbacks/${id}`;
  try {
    await deleteDoc(doc(db, 'feedbacks', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
};

let cachedApprovedFeedbacks: any[] | null = null;
const approvedFeedbackSubscribers = new Set<(feedbacks: any[]) => void>();
let unsubApprovedFeedbacks: (() => void) | null = null;
let fallbackApprovedFeedbacks: (() => void) | null = null;

export const subscribeToFeedbacks = (callback: (feedbacks: any[]) => void) => {
  const path = 'feedbacks';
  const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(200));
  let fallbackUnsub: (() => void) | null = null;
  const primaryUnsub = onSnapshot(q, (snapshot) => {
    callback(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
  }, (error: any) => {
    if (error?.code !== 'failed-precondition') {
      handleFirestoreError(error, OperationType.GET, path, false);
      return;
    }
    console.warn("Ordered feedbacks failed, falling back to unordered", error);
    fallbackUnsub = onSnapshot(query(collection(db, path), limit(200)), (fallbackSnap) => {
      const results = fallbackSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      results.sort((a: any, b: any) => {
        const timeA = a.createdAt?.toMillis ? a.createdAt.toMillis() : (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : 0);
        const timeB = b.createdAt?.toMillis ? b.createdAt.toMillis() : (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : 0);
        return timeB - timeA;
      });
      callback(results);
    }, (fallbackError) => {
      handleFirestoreError(fallbackError, OperationType.GET, path, false);
    });
  });
  return () => {
    primaryUnsub();
    if (fallbackUnsub) fallbackUnsub();
  };
};

export const subscribeToApprovedFeedbacks = (callback: (feedbacks: any[]) => void) => {
  approvedFeedbackSubscribers.add(callback);
  if (cachedApprovedFeedbacks !== null) {
    callback(cachedApprovedFeedbacks);
  }
  if (!unsubApprovedFeedbacks) {
    const path = 'feedbacks';
    const q = query(collection(db, path), where('status', '==', 'approved'), orderBy('createdAt', 'desc'), limit(100));
    const notify = (results: any[]) => {
      cachedApprovedFeedbacks = results;
      approvedFeedbackSubscribers.forEach(cb => {
        try {
          cb(results);
        } catch (e) {
          console.error('Error notifying approved feedbacks subscriber:', e);
        }
      });
    };
    unsubApprovedFeedbacks = onSnapshot(q, (snapshot) => {
      notify(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, (error: any) => {
      if (error?.code !== 'failed-precondition') {
        handleFirestoreError(error, OperationType.GET, path, false);
        return;
      }
      console.warn("Ordered approved feedbacks failed, falling back to client filter", error);
      const fallbackQ = query(collection(db, path), where('status', '==', 'approved'), limit(100));
      fallbackApprovedFeedbacks = onSnapshot(fallbackQ, (fallbackSnap) => {
        const results = fallbackSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        results.sort((a: any, b: any) => {
          const timeA = a.createdAt?.toMillis ? a.createdAt.toMillis() : (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : 0);
          const timeB = b.createdAt?.toMillis ? b.createdAt.toMillis() : (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : 0);
          return timeB - timeA;
        });
        notify(results);
      }, (fallbackError) => {
        handleFirestoreError(fallbackError, OperationType.GET, path, false);
      });
    });
  }
  return () => {
    approvedFeedbackSubscribers.delete(callback);
    if (fallbackApprovedFeedbacks && approvedFeedbackSubscribers.size === 0) {
      fallbackApprovedFeedbacks();
      fallbackApprovedFeedbacks = null;
    }
  };
};

export const subscribeToAddons = (callback: (addons: any[]) => void, _companyId?: CompanyId) => {
  const path = 'addons';
  const q = query(collection(db, path), limit(200));
  return onSnapshot(q, (snapshot) => {
    callback(
      snapshot.docs
        .map(doc => ({ id: doc.id, ...doc.data() }))
        .filter(item => isOfficialOperationRecord(item))
    );
  }, (error) => handleFirestoreError(error, OperationType.LIST, path, false));
};

export const saveAddon = async (data: any) => {
  const path = 'addons';
  try {
    let savedId = data.id;
    if (data.id) {
      const { id, ...rest } = data;
      const safeCompany = preserveOrDefaultCompanyId(rest.companyId);
      await setDoc(
        doc(db, path, id),
        sanitize({ ...rest, companyId: safeCompany, updatedAt: serverTimestamp() }),
        { merge: true }
      );
      savedId = id;
    } else {
      const docRef = await addDoc(collection(db, path), sanitize({
        ...data,
        sourceType: data.sourceType || 'service',
        chargeMode: data.chargeMode === 'per_item' ? 'per_item' : 'per_unit',
        companyId: OFFICIAL_COMPANY_ID,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
      savedId = docRef.id;
    }

    // Sync price, description, and active flag back to the originating stock item without touching cost or quantity
    if (data.sourceType === 'stock' && data.sourceInsumoId) {
      const stockPatch = sanitize({
        addonSalePrice: Number(data.price) || 0,
        availableAsAddon: Boolean(data.active),
        ...(data.description !== undefined ? { description: data.description } : {}),
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'insumos', data.sourceInsumoId), stockPatch).catch(() => {});
      await updateDoc(doc(db, 'componentes', data.sourceInsumoId), stockPatch).catch(() => {});
    }

    return savedId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
};

export const getAddons = async (_companyId?: CompanyId): Promise<any[]> => {
  const path = 'addons';
  try {
    const q = query(collection(db, path), limit(200));
    const snapshot = await getDocs(q);
    return snapshot.docs
      .map(doc => ({ id: doc.id, ...doc.data() }))
      .filter(item => isOfficialOperationRecord(item));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path, false);
    return [];
  }
};

export const deleteAddon = async (id: string) => {
  const path = `addons/${id}`;
  try {
    await deleteDoc(doc(db, 'addons', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
};

export const subscribeToPrizes = (callback: (prizes: any[]) => void, _companyId?: CompanyId) => {
  const path = 'prizes';
  const q = query(collection(db, path), limit(100));
  return onSnapshot(q, (snapshot) => {
    callback(
      snapshot.docs
        .map(doc => ({ id: doc.id, ...doc.data() }))
        .filter(item => isOfficialOperationRecord(item))
    );
  }, (error) => handleFirestoreError(error, OperationType.LIST, path, false));
};

export const savePrize = async (data: any) => {
  const path = 'prizes';
  try {
    if (data.id) {
      const { id, ...rest } = data;
      const safeCompany = preserveOrDefaultCompanyId(rest.companyId);
      await setDoc(doc(db, path, id), sanitize({ ...rest, companyId: safeCompany }), { merge: true });
      return id;
    } else {
      const docRef = await addDoc(collection(db, path), sanitize({
        ...data,
        companyId: OFFICIAL_COMPANY_ID,
        createdAt: serverTimestamp()
      }));
      return docRef.id;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
};

export const deletePrize = async (id: string) => {
  const path = `prizes/${id}`;
  try {
    await deleteDoc(doc(db, 'prizes', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
};

export const saveMonthlyProfitHistory = async (_companyId: CompanyId, data: { month: string; netProfit: number }) => {
  const path = 'monthly_profit_history';
  try {
    await addDoc(collection(db, path), sanitize({
      ...data,
      companyId: OFFICIAL_COMPANY_ID,
      createdAt: serverTimestamp()
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
};

export const subscribeToMonthlyProfitHistory = (callback: (entries: any[]) => void, _companyId?: CompanyId) => {
  const path = 'monthly_profit_history';
  const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(200));
    
  return onSnapshot(q, (snapshot) => {
    callback(
      snapshot.docs
        .map(doc => ({ id: doc.id, ...doc.data() }))
        .filter(item => isOfficialOperationRecord(item))
    );
  }, (error) => handleFirestoreError(error, OperationType.LIST, path, false));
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
  const path = 'checkout_funnel_logs';
  try {
    await addDoc(collection(db, path), sanitize({
      ...data,
      companyId: OFFICIAL_COMPANY_ID,
      stepName,
      createdAt: serverTimestamp()
    }));
  } catch (error) {
    console.warn("Could not log checkout event", error);
  }
};

export const subscribeToCheckoutEvents = (callback: (events: any[]) => void, _companyId?: string) => {
  const path = 'checkout_funnel_logs';
  const q = query(collection(db, path), limit(300));
    
  return onSnapshot(q, (snapshot) => {
    const list = snapshot.docs
      .map(doc => ({ id: doc.id, ...doc.data() }))
      .filter(item => isOfficialOperationRecord(item));
    list.sort((a: any, b: any) => {
      const timeA = a.createdAt?.toMillis ? a.createdAt.toMillis() : (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : 0);
      const timeB = b.createdAt?.toMillis ? b.createdAt.toMillis() : (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : 0);
      return timeB - timeA;
    });
    callback(list);
  }, (error) => {
    handleFirestoreError(error, OperationType.LIST, path, false);
  });
};

export interface SystemResetOptions {
  includeMarketing?: boolean;
  disableTestMode?: boolean;
}

export interface SystemResetResult {
  totalDeleted: number;
  clearedCollections: string[];
  failedCollections: { collection: string; error: string }[];
}

export const performSystemReset = async (
  options: SystemResetOptions = {}
): Promise<SystemResetResult> => {
  const { includeMarketing = true, disableTestMode = true } = options;

  const coreCollections = [
    'customers',
    'memories',
    'products',
    'insumos',
    'insumo_movements',
    'componentes',
    'componente_movements',
    'suppliers',
    'purchase_orders',
    'productionBatches',
    'orders',
    'finance',
    'monthly_profit_history',
    'checkout_funnel_logs',
    'giftLists',
    'feedbacks',
    'suggestions',
    'reviews',
    'checklist',
    'events',
    'telegram_logs',
    'audit_logs',
  ];

  const marketingCollections = includeMarketing
    ? [
        'coupons',
        'campaigns',
        'promotional_campaigns',
        'product_collections',
        'product_campaigns',
      ]
    : [];

  const collectionsToClear = [...coreCollections, ...marketingCollections];
  const clearedCollections: string[] = [];
  const failedCollections: { collection: string; error: string }[] = [];
  let totalDeleted = 0;

  // Delete nested order version snapshots before deleting parent orders
  try {
    const ordersSnap = await getDocs(collection(db, 'orders'));
    for (const orderDoc of ordersSnap.docs) {
      const versionsSnap = await getDocs(collection(db, 'orders', orderDoc.id, 'versions'));
      if (!versionsSnap.empty) {
        for (let i = 0; i < versionsSnap.docs.length; i += 400) {
          const batch = writeBatch(db);
          const chunk = versionsSnap.docs.slice(i, i + 400);
          chunk.forEach((vDoc) => batch.delete(vDoc.ref));
          await batch.commit();
          totalDeleted += chunk.length;
        }
      }
    }
  } catch (err: any) {
    console.warn('Skipped order versions cleanup:', err);
  }

  for (const colName of collectionsToClear) {
    try {
      const snapshot = await getDocs(collection(db, colName));
      if (!snapshot.empty) {
        for (let i = 0; i < snapshot.docs.length; i += 400) {
          const batch = writeBatch(db);
          const chunk = snapshot.docs.slice(i, i + 400);
          chunk.forEach((docSnap) => batch.delete(doc(db, colName, docSnap.id)));
          await batch.commit();
          totalDeleted += chunk.length;
        }
      }
      clearedCollections.push(colName);
    } catch (e: any) {
      console.error(`Error resetting collection ${colName}:`, e);
      failedCollections.push({
        collection: colName,
        error: e?.message || 'Erro desconhecido',
      });
    }
  }

  if (disableTestMode) {
    const ateliers: CompanyId[] = ['madrinha'];
    await Promise.all(
      ateliers.map(async (id) => {
        try {
          await setDoc(doc(db, 'settings', id), { test_mode: false }, { merge: true });
          await setDoc(doc(db, 'public_settings', id), { id, test_mode: false }, { merge: true });
        } catch (err) {
          console.warn(`Could not update test_mode for ${id}:`, err);
        }
      })
    );
  }

  // Clear local caches left over from test sessions
  try {
    if (typeof localStorage !== 'undefined') {
      [
        'unified_cart_v2',
        'unified_gift_list_v2',
        'unified_favorites_v2',
        'last_backup_date',
      ].forEach((key) => localStorage.removeItem(key));
    }
  } catch {
    // Ignore storage access errors
  }

  if (failedCollections.length > 0 && clearedCollections.length === 0) {
    throw new Error(
      `Falha ao resetar o banco de dados: ${failedCollections.map((f) => `${f.collection} (${f.error})`).join(', ')}`
    );
  }

  return { totalDeleted, clearedCollections, failedCollections };
};

export const subscribeToCollections = (callback: (collections: any[]) => void) => {
  const path = 'product_collections';
  const q = query(collection(db, path), limit(100));
  return onSnapshot(q, (snapshot) => {
    callback(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
  }, (error) => handleFirestoreError(error, OperationType.LIST, path, false));
};

export const saveCollection = async (data: any) => {
  const path = 'product_collections';
  try {
    if (data.id) {
      const { id, ...rest } = data;
      await setDoc(doc(db, path, id), sanitize(rest), { merge: true });
      return id;
    } else {
      const docRef = await addDoc(collection(db, path), sanitize({
        ...data,
        createdAt: serverTimestamp()
      }));
      return docRef.id;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
};

export const deleteCollection = async (id: string) => {
  const path = `product_collections/${id}`;
  try {
    await deleteDoc(doc(db, 'product_collections', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
};

// ----------------------------------------------------
// MEDIA CENTER (FOLDERS & FILES)
// ----------------------------------------------------

export const subscribeToMediaFolders = (callback: (folders: any[]) => void) => {
  const path = 'media_folders';
  const q = query(collection(db, path), limit(100));
  return onSnapshot(q, (snapshot) => {
    callback(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
  }, (error) => handleFirestoreError(error, OperationType.LIST, path, false));
};

export const saveMediaFolder = async (data: any) => {
  const path = 'media_folders';
  try {
    if (data.id) {
      const { id, ...rest } = data;
      await setDoc(doc(db, path, id), sanitize(rest), { merge: true });
      return id;
    } else {
      const docRef = await addDoc(collection(db, path), sanitize({
        ...data,
        createdAt: serverTimestamp()
      }));
      return docRef.id;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
};

export const deleteMediaFolder = async (id: string) => {
  const path = `media_folders/${id}`;
  try {
    await deleteDoc(doc(db, 'media_folders', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
};

export const subscribeToMediaFiles = (callback: (files: any[]) => void) => {
  const path = 'media_files';
  const q = query(collection(db, path), limit(200));
  return onSnapshot(q, (snapshot) => {
    callback(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
  }, (error) => handleFirestoreError(error, OperationType.LIST, path, false));
};

export const saveMediaFile = async (data: any) => {
  const path = 'media_files';
  try {
    if (data.id) {
      const { id, ...rest } = data;
      await setDoc(doc(db, path, id), sanitize(rest), { merge: true });
      return id;
    } else {
      const docRef = await addDoc(collection(db, path), sanitize({
        ...data,
        createdAt: serverTimestamp()
      }));
      return docRef.id;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
};

export const deleteMediaFile = async (id: string) => {
  const path = `media_files/${id}`;
  try {
    await deleteDoc(doc(db, 'media_files', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
};

// ----------------------------------------------------
// CAMPAIGNS (CAMPANHAS)
// ----------------------------------------------------

let cachedCampaigns: Campaign[] | null = null;
const campaignSubscribers = new Set<(campaigns: Campaign[]) => void>();
let unsubCampaigns: (() => void) | null = null;

export const subscribeToCampaigns = (callback: (campaigns: Campaign[]) => void, _companyId?: CompanyId) => {
  const filteredCallback = (list: Campaign[]) => {
    callback(list.filter(c => isOfficialOperationRecord(c)));
  };

  campaignSubscribers.add(filteredCallback);
  if (cachedCampaigns !== null) {
    filteredCallback(cachedCampaigns);
  }

  if (!unsubCampaigns) {
    const path = 'campaigns';
    const q = query(collection(db, path), limit(100));
    unsubCampaigns = onSnapshot(q, (snapshot) => {
      const results = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Campaign));
      results.sort((a, b) => (b.priority || 0) - (a.priority || 0));
      cachedCampaigns = results;
      campaignSubscribers.forEach(cb => {
        try {
          cb(results);
        } catch (e) {
          console.error('Error notifying campaigns subscriber:', e);
        }
      });
    }, (error) => handleFirestoreError(error, OperationType.LIST, path, false));
  }

  return () => {
    campaignSubscribers.delete(filteredCallback);
  };
};

export const saveCampaign = async (data: Partial<Campaign>) => {
  const path = 'campaigns';
  try {
    if (data.id) {
      const { id, ...rest } = data;
      const camRef = doc(db, path, id);
      const snap = await getDoc(camRef);
      const oldData = snap.exists() ? snap.data() : {};
      const safeCompany = preserveOrDefaultCompanyId(rest.companyId || oldData?.companyId);
      
      await setDoc(camRef, sanitize({ ...rest, companyId: safeCompany, updatedAt: serverTimestamp() }), { merge: true });
      await createAuditLog('Configurações', 'Alteração', id, data.title || 'Campanha', { oldData: oldData, newData: { ...rest, companyId: safeCompany } }, safeCompany);
      return id;
    } else {
      const docRef = await addDoc(collection(db, path), sanitize({
        ...data,
        companyId: OFFICIAL_COMPANY_ID,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      }));
      await createAuditLog('Configurações', 'Criação', docRef.id, data.title || 'Campanha', { newData: { ...data, companyId: OFFICIAL_COMPANY_ID } }, OFFICIAL_COMPANY_ID);
      return docRef.id;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
};

export const deleteCampaign = async (id: string) => {
  const path = `campaigns/${id}`;
  try {
    await deleteDoc(doc(db, 'campaigns', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
};

// ----------------------------------------------------
// COUPONS (CUPONS)
// ----------------------------------------------------

export const subscribeToCoupons = (callback: (coupons: Coupon[]) => void, _companyId?: CompanyId) => {
  const path = 'coupons';
  const q = query(collection(db, path), limit(100));
  
  return onSnapshot(q, (snapshot) => {
    callback(
      snapshot.docs
        .map(doc => ({ id: doc.id, ...doc.data() } as Coupon))
        .filter(item => isOfficialOperationRecord(item))
    );
  }, (error) => handleFirestoreError(error, OperationType.LIST, path, false));
};

export const saveCoupon = async (data: Partial<Coupon>) => {
  const path = 'coupons';
  try {
    if (data.id) {
      const { id, ...rest } = data;
      const coupRef = doc(db, path, id);
      const snap = await getDoc(coupRef);
      const oldData = snap.exists() ? snap.data() : {};
      const safeCompany = preserveOrDefaultCompanyId(rest.companyId || oldData?.companyId);
      
      await setDoc(coupRef, sanitize({ ...rest, companyId: safeCompany }), { merge: true });
      await createAuditLog('Configurações', 'Alteração', id, data.code || 'Cupom', { oldData: oldData, newData: { ...rest, companyId: safeCompany } }, safeCompany);
      return id;
    } else {
      const docRef = await addDoc(collection(db, path), sanitize({
        ...data,
        companyId: OFFICIAL_COMPANY_ID,
        createdAt: serverTimestamp()
      }));
      await createAuditLog('Configurações', 'Criação', docRef.id, data.code || 'Cupom', { newData: { ...data, companyId: OFFICIAL_COMPANY_ID } }, OFFICIAL_COMPANY_ID);
      return docRef.id;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
};

export const deleteCoupon = async (id: string) => {
  const path = `coupons/${id}`;
  try {
    await deleteDoc(doc(db, 'coupons', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
};

export const getCoupons = async (_companyId?: CompanyId): Promise<Coupon[]> => {
  const path = 'coupons';
  try {
    const q = query(collection(db, path), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map(doc => ({ id: doc.id, ...doc.data() } as Coupon))
      .filter(item => isOfficialOperationRecord(item));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path, false);
    return [];
  }
};

export const createProductionBatch = async (batch: Omit<ProductionBatch, 'id'>) => {
  try {
    const resolvedCompanyId = OFFICIAL_COMPANY_ID;
    const docRef = await addDoc(collection(db, 'productionBatches'), {
      ...batch,
      companyId: resolvedCompanyId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    
    // Update linked orders with the batchId
    for (const orderId of batch.orderIds) {
      const orderRef = doc(db, 'orders', orderId);
      await updateDoc(orderRef, { batchId: docRef.id });
    }
    
    await createAuditLog('Produção', 'Criação', docRef.id, `Lote #${docRef.id.substring(0,6)}`, { newData: { ...batch, companyId: resolvedCompanyId } }, resolvedCompanyId);
    
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'productionBatches');
    return null;
  }
};

export const updateProductionBatch = async (batchId: string, data: Partial<ProductionBatch>) => {
  try {
    const docRef = doc(db, 'productionBatches', batchId);
    const snap = await getDoc(docRef);
    const oldData = snap.exists() ? snap.data() : {};
    
    await updateDoc(docRef, {
      ...data,
      updatedAt: serverTimestamp()
    });
    
    await createAuditLog('Produção', 'Alteração', batchId, `Lote #${batchId.substring(0,6)}`, { oldData: oldData, newData: { ...oldData, ...data } });
    
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `productionBatches/${batchId}`);
    return false;
  }
};

export const subscribeToProductionBatches = (_companyId: CompanyId | 'all', callback: (batches: ProductionBatch[]) => void) => {
  const q = query(collection(db, 'productionBatches'), limit(150));
    
  return onSnapshot(q, (snapshot) => {
    const batches = snapshot.docs
      .map(doc => ({ id: doc.id, ...doc.data() } as ProductionBatch))
      .filter(item => isOfficialOperationRecord(item));
    callback(batches);
  }, (error) => handleFirestoreError(error, OperationType.LIST, 'productionBatches', false));
};

export const subscribeToAuditLogs = (callback: (logs: AuditLog[]) => void, _companyId?: CompanyId) => {
  const path = 'audit_logs';
  const q = query(collection(db, path), orderBy('timestamp', 'desc'), limit(300));
  
  return onSnapshot(q, (snapshot) => {
    const raw = snapshot.docs
      .map(doc => ({ id: doc.id, ...doc.data() } as AuditLog))
      .filter(item => isOfficialOperationRecord(item));
    callback(raw);
  }, (error) => handleFirestoreError(error, OperationType.LIST, path, false));
};




