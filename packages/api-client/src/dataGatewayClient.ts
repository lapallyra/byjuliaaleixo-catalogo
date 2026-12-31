import { ApiClientError, apiRequest, buildApiUrl } from "./httpClient.js";

export interface DomainQueryFilter {
  field: string;
  op: "==" | "!=" | "<" | "<=" | ">" | ">=" | "in" | "array-contains";
  value: unknown;
}

export interface DomainQueryOptions {
  filters?: DomainQueryFilter[];
  orderBy?: string;
  orderDir?: "asc" | "desc";
  limit?: number;
  bearerToken?: string | null;
  baseUrl?: string;
}

export interface AdminBatchOperation {
  op: "create" | "update" | "delete";
  collection: string;
  id?: string;
  data?: Record<string, unknown>;
  merge?: boolean;
}

type TokenProvider = () => Promise<string | null> | string | null;

let adminTokenProvider: TokenProvider | null = null;
let customerTokenProvider: TokenProvider | null = null;

export function configureAdminTokenProvider(provider: TokenProvider | null): void {
  adminTokenProvider = provider;
}

export function configureCustomerTokenProvider(provider: TokenProvider | null): void {
  customerTokenProvider = provider;
}

async function resolveAdminBearer(explicit?: string | null): Promise<string | null> {
  if (explicit) return explicit;
  if (adminTokenProvider) {
    try {
      const token = await adminTokenProvider();
      if (token) return token;
    } catch {
      // ignore provider failure
    }
  }
  return null;
}

async function resolveCustomerBearer(explicit?: string | null): Promise<string | null> {
  if (explicit) return explicit;
  if (customerTokenProvider) {
    try {
      const token = await customerTokenProvider();
      if (token) return token;
    } catch {
      // ignore provider failure
    }
  }
  return null;
}

function buildQueryString(options?: DomainQueryOptions): string {
  if (!options) return "";
  const params = new URLSearchParams();
  if (options.filters && options.filters.length > 0) {
    params.set("filters", JSON.stringify(options.filters));
  }
  if (options.orderBy) {
    params.set("orderBy", options.orderBy);
    if (options.orderDir) params.set("orderDir", options.orderDir);
  }
  if (typeof options.limit === "number" && Number.isFinite(options.limit)) {
    params.set("limit", String(Math.floor(options.limit)));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

// Local same-tab invalidation bus so mutations reflect immediately in active subscribers
type LocalInvalidationListener = (collection: string) => void;
const localInvalidationListeners = new Set<LocalInvalidationListener>();

export function notifyLocalCollectionChange(collection: string): void {
  for (const listener of localInvalidationListeners) {
    try {
      listener(collection);
    } catch {
      // ignore
    }
  }
}

// ============================================================================
// PUBLIC STOREFRONT DATA GATEWAY
// ============================================================================

export async function fetchPublicCollection<T = Record<string, any>>(
  collection: string,
  options?: DomainQueryOptions
): Promise<T[]> {
  const qs = buildQueryString(options);
  const { ok, status, data } = await apiRequest<{ success?: boolean; items?: T[]; error?: string }>(
    `/api/public/store/${encodeURIComponent(collection)}${qs}`,
    { method: "GET", baseUrl: options?.baseUrl }
  );
  if (!ok || data?.success === false) {
    throw new ApiClientError(data?.error || `Falha ao carregar ${collection}.`, status, undefined, data);
  }
  return Array.isArray(data?.items) ? data.items : [];
}

export async function fetchPublicDoc<T = Record<string, any>>(
  collection: string,
  id: string,
  baseUrl?: string
): Promise<T | null> {
  const { ok, status, data } = await apiRequest<{ success?: boolean; item?: T | null; error?: string }>(
    `/api/public/store/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`,
    { method: "GET", baseUrl }
  );
  if (status === 404) return null;
  if (!ok || data?.success === false) {
    throw new ApiClientError(data?.error || `Falha ao carregar ${collection}/${id}.`, status, undefined, data);
  }
  return (data?.item ?? null) as T | null;
}

export async function createPublicFeedback(
  payload: Record<string, unknown>,
  baseUrl?: string
): Promise<{ id: string; item: Record<string, any> }> {
  const { ok, status, data } = await apiRequest<{
    success?: boolean;
    id?: string;
    item?: Record<string, any>;
    error?: string;
  }>("/api/public/feedbacks", {
    method: "POST",
    baseUrl,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!ok || !data?.success) {
    throw new ApiClientError(data?.error || "Erro ao enviar avaliação.", status, undefined, data);
  }
  notifyLocalCollectionChange(payload.kind === "review" ? "reviews" : "feedbacks");
  return { id: String(data.id || ""), item: data.item || {} };
}

export async function createPublicSuggestion(
  payload: Record<string, unknown>,
  baseUrl?: string
): Promise<{ id: string; item: Record<string, any> }> {
  const { ok, status, data } = await apiRequest<{
    success?: boolean;
    id?: string;
    item?: Record<string, any>;
    error?: string;
  }>("/api/public/suggestions", {
    method: "POST",
    baseUrl,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!ok || !data?.success) {
    throw new ApiClientError(data?.error || "Erro ao enviar sugestão.", status, undefined, data);
  }
  notifyLocalCollectionChange("suggestions");
  return { id: String(data.id || ""), item: data.item || {} };
}

export async function logPublicCheckoutFunnel(
  payload: Record<string, unknown>,
  baseUrl?: string
): Promise<void> {
  try {
    await apiRequest("/api/public/checkout-funnel", {
      method: "POST",
      baseUrl,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-blocking analytics
  }
}

export function subscribePublicCollection<T = Record<string, any>>(
  collection: string,
  onData: (items: T[]) => void,
  options?: DomainQueryOptions & { onError?: (err: unknown) => void; pollFallbackMs?: number }
): () => void {
  let active = true;
  let inFlight = false;
  let eventSource: EventSource | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  const refresh = async () => {
    if (!active || inFlight) return;
    inFlight = true;
    try {
      const items = await fetchPublicCollection<T>(collection, options);
      if (active) onData(items);
    } catch (err) {
      if (active && options?.onError) options.onError(err);
    } finally {
      inFlight = false;
    }
  };

  void refresh();

  const localListener: LocalInvalidationListener = (changedCol) => {
    if (changedCol === collection) void refresh();
  };
  localInvalidationListeners.add(localListener);

  if (typeof window !== "undefined" && typeof EventSource !== "undefined") {
    try {
      const url = buildApiUrl(
        `/api/realtime/public?collections=${encodeURIComponent(collection)}`,
        options?.baseUrl
      );
      eventSource = new EventSource(url);
      eventSource.addEventListener("domain_change", () => {
        void refresh();
      });
    } catch {
      // Fallback to polling below
    }
  }

  if (options?.pollFallbackMs && options.pollFallbackMs > 0) {
    pollTimer = setInterval(() => {
      void refresh();
    }, options.pollFallbackMs);
  }

  return () => {
    active = false;
    localInvalidationListeners.delete(localListener);
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };
}

// ============================================================================
// CUSTOMER PORTAL DATA GATEWAY
// ============================================================================

export async function fetchCustomerPortalCollection<T = Record<string, any>>(
  collection: string,
  bearerToken?: string | null,
  baseUrl?: string
): Promise<T[]> {
  const token = await resolveCustomerBearer(bearerToken);
  const { ok, status, data } = await apiRequest<{ success?: boolean; items?: T[]; error?: string }>(
    `/api/customer/portal/${encodeURIComponent(collection)}`,
    { method: "GET", bearerToken: token, baseUrl }
  );
  if (!ok || data?.success === false) {
    throw new ApiClientError(data?.error || "Erro ao carregar dados da conta.", status, undefined, data);
  }
  return Array.isArray(data?.items) ? data.items : [];
}

export async function createCustomerPortalDoc<T = Record<string, any>>(
  collection: string,
  payload: Record<string, unknown>,
  bearerToken?: string | null,
  baseUrl?: string
): Promise<{ id: string; item: T }> {
  const token = await resolveCustomerBearer(bearerToken);
  const { ok, status, data } = await apiRequest<{
    success?: boolean;
    id?: string;
    item?: T;
    error?: string;
  }>(`/api/customer/portal/${encodeURIComponent(collection)}`, {
    method: "POST",
    bearerToken: token,
    baseUrl,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!ok || !data?.success) {
    throw new ApiClientError(data?.error || "Erro ao salvar registro.", status, undefined, data);
  }
  notifyLocalCollectionChange(collection);
  return { id: String(data.id || ""), item: (data.item || {}) as T };
}

export async function updateCustomerPortalDoc<T = Record<string, any>>(
  collection: string,
  id: string,
  payload: Record<string, unknown>,
  bearerToken?: string | null,
  baseUrl?: string
): Promise<{ id: string; item: T }> {
  const token = await resolveCustomerBearer(bearerToken);
  const { ok, status, data } = await apiRequest<{
    success?: boolean;
    id?: string;
    item?: T;
    error?: string;
  }>(`/api/customer/portal/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`, {
    method: "PATCH",
    bearerToken: token,
    baseUrl,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!ok || !data?.success) {
    throw new ApiClientError(data?.error || "Erro ao atualizar registro.", status, undefined, data);
  }
  notifyLocalCollectionChange(collection);
  return { id: String(data.id || id), item: (data.item || {}) as T };
}

export async function deleteCustomerPortalDoc(
  collection: string,
  id: string,
  bearerToken?: string | null,
  baseUrl?: string
): Promise<void> {
  const token = await resolveCustomerBearer(bearerToken);
  const { ok, status, data } = await apiRequest<{ success?: boolean; error?: string }>(
    `/api/customer/portal/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`,
    { method: "DELETE", bearerToken: token, baseUrl }
  );
  if (!ok || data?.success === false) {
    throw new ApiClientError(data?.error || "Erro ao remover registro.", status, undefined, data);
  }
  notifyLocalCollectionChange(collection);
}

export async function updateCustomerFavorites(
  favorites: string[],
  bearerToken?: string | null,
  baseUrl?: string
): Promise<string[]> {
  const token = await resolveCustomerBearer(bearerToken);
  const { ok, status, data } = await apiRequest<{
    success?: boolean;
    favorites?: string[];
    error?: string;
  }>("/api/customer/favorites", {
    method: "PUT",
    bearerToken: token,
    baseUrl,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ favorites }),
  });
  if (!ok || !data?.success) {
    throw new ApiClientError(data?.error || "Erro ao salvar favoritos.", status, undefined, data);
  }
  return Array.isArray(data.favorites) ? data.favorites : favorites;
}

export async function saveCustomerCart(
  cart: unknown[],
  bearerToken?: string | null,
  baseUrl?: string
): Promise<void> {
  const token = await resolveCustomerBearer(bearerToken);
  const { ok, status, data } = await apiRequest<{ success?: boolean; error?: string }>(
    "/api/customer/cart",
    {
      method: "PUT",
      bearerToken: token,
      baseUrl,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cart }),
    }
  );
  if (!ok || !data?.success) {
    throw new ApiClientError(data?.error || "Erro ao salvar carrinho.", status, undefined, data);
  }
}

// ============================================================================
// ADMIN ERP DATA GATEWAY (RBAC + PIN + OPTIMISTIC CONCURRENCY + ATOMIC BATCH)
// ============================================================================

export async function fetchAdminCollection<T = Record<string, any>>(
  collection: string,
  options?: DomainQueryOptions
): Promise<T[]> {
  const token = await resolveAdminBearer(options?.bearerToken);
  const qs = buildQueryString(options);
  const { ok, status, data } = await apiRequest<{
    success?: boolean;
    items?: T[];
    code?: string;
    error?: string;
  }>(`/api/admin/domain/${encodeURIComponent(collection)}${qs}`, {
    method: "GET",
    bearerToken: token,
    baseUrl: options?.baseUrl,
  });
  if (!ok || data?.success === false) {
    throw new ApiClientError(
      data?.error || `Falha ao listar ${collection}.`,
      status,
      data?.code,
      data
    );
  }
  return Array.isArray(data?.items) ? data.items : [];
}

export async function fetchAdminDoc<T = Record<string, any>>(
  collection: string,
  id: string,
  options?: { bearerToken?: string | null; baseUrl?: string }
): Promise<T | null> {
  const token = await resolveAdminBearer(options?.bearerToken);
  const { ok, status, data } = await apiRequest<{
    success?: boolean;
    item?: T | null;
    code?: string;
    error?: string;
  }>(`/api/admin/domain/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`, {
    method: "GET",
    bearerToken: token,
    baseUrl: options?.baseUrl,
  });
  if (status === 404) return null;
  if (!ok || data?.success === false) {
    throw new ApiClientError(
      data?.error || `Falha ao consultar ${collection}/${id}.`,
      status,
      data?.code,
      data
    );
  }
  return (data?.item ?? null) as T | null;
}

export async function fetchAdminSubcollection<T = Record<string, any>>(
  collection: string,
  id: string,
  subcollection: string,
  options?: DomainQueryOptions
): Promise<T[]> {
  const token = await resolveAdminBearer(options?.bearerToken);
  const qs = buildQueryString(options);
  const { ok, status, data } = await apiRequest<{
    success?: boolean;
    items?: T[];
    code?: string;
    error?: string;
  }>(
    `/api/admin/domain/${encodeURIComponent(collection)}/${encodeURIComponent(id)}/${encodeURIComponent(subcollection)}${qs}`,
    {
      method: "GET",
      bearerToken: token,
      baseUrl: options?.baseUrl,
    }
  );
  if (!ok || data?.success === false) {
    throw new ApiClientError(
      data?.error || `Falha ao listar ${collection}/${id}/${subcollection}.`,
      status,
      data?.code,
      data
    );
  }
  return Array.isArray(data?.items) ? data.items : [];
}

export async function createAdminRecord<T = Record<string, any>>(
  collection: string,
  record: Record<string, unknown>,
  options?: { id?: string; merge?: boolean; bearerToken?: string | null; baseUrl?: string }
): Promise<{ id: string; item: T }> {
  const token = await resolveAdminBearer(options?.bearerToken);
  const { ok, status, data } = await apiRequest<{
    success?: boolean;
    id?: string;
    item?: T;
    code?: string;
    error?: string;
  }>(`/api/admin/domain/${encodeURIComponent(collection)}`, {
    method: "POST",
    bearerToken: token,
    baseUrl: options?.baseUrl,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: options?.id,
      merge: options?.merge,
      data: record,
    }),
  });
  if (!ok || !data?.success) {
    throw new ApiClientError(
      data?.error || `Falha ao criar registro em ${collection}.`,
      status,
      data?.code,
      data
    );
  }
  notifyLocalCollectionChange(collection);
  return { id: String(data.id || options?.id || ""), item: (data.item || {}) as T };
}

export async function updateAdminRecord<T = Record<string, any>>(
  collection: string,
  id: string,
  patch: Record<string, unknown>,
  options?: {
    merge?: boolean;
    expectedUpdatedAt?: string | number | null;
    expectedVersion?: number | null;
    bearerToken?: string | null;
    baseUrl?: string;
  }
): Promise<{ id: string; item: T }> {
  const token = await resolveAdminBearer(options?.bearerToken);
  const { ok, status, data } = await apiRequest<{
    success?: boolean;
    id?: string;
    item?: T;
    code?: string;
    error?: string;
  }>(`/api/admin/domain/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`, {
    method: "PATCH",
    bearerToken: token,
    baseUrl: options?.baseUrl,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      merge: options?.merge,
      expectedUpdatedAt: options?.expectedUpdatedAt,
      expectedVersion: options?.expectedVersion,
      data: patch,
    }),
  });
  if (!ok || !data?.success) {
    throw new ApiClientError(
      data?.error || `Falha ao atualizar ${collection}/${id}.`,
      status,
      data?.code,
      data
    );
  }
  notifyLocalCollectionChange(collection);
  return { id: String(data.id || id), item: (data.item || {}) as T };
}

export async function deleteAdminRecord(
  collection: string,
  id: string,
  options?: { bearerToken?: string | null; baseUrl?: string }
): Promise<void> {
  const token = await resolveAdminBearer(options?.bearerToken);
  const { ok, status, data } = await apiRequest<{
    success?: boolean;
    code?: string;
    error?: string;
  }>(`/api/admin/domain/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`, {
    method: "DELETE",
    bearerToken: token,
    baseUrl: options?.baseUrl,
  });
  if (!ok || data?.success === false) {
    throw new ApiClientError(
      data?.error || `Falha ao remover ${collection}/${id}.`,
      status,
      data?.code,
      data
    );
  }
  notifyLocalCollectionChange(collection);
}

export async function executeAdminBatch(
  operations: AdminBatchOperation[],
  options?: { bearerToken?: string | null; baseUrl?: string }
): Promise<{ count: number }> {
  const token = await resolveAdminBearer(options?.bearerToken);
  const { ok, status, data } = await apiRequest<{
    success?: boolean;
    count?: number;
    code?: string;
    error?: string;
  }>("/api/admin/domain/batch", {
    method: "POST",
    bearerToken: token,
    baseUrl: options?.baseUrl,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ operations }),
  });
  if (!ok || !data?.success) {
    throw new ApiClientError(
      data?.error || "Falha ao executar lote administrativo.",
      status,
      data?.code,
      data
    );
  }
  const uniqueCols = new Set(operations.map((o) => o.collection));
  for (const col of uniqueCols) {
    notifyLocalCollectionChange(col);
  }
  return { count: Number(data.count || operations.length) };
}

export function subscribeAdminCollection<T = Record<string, any>>(
  collection: string,
  onData: (items: T[]) => void,
  options?: DomainQueryOptions & { onError?: (err: unknown) => void; pollFallbackMs?: number }
): () => void {
  let active = true;
  let inFlight = false;
  let eventSource: EventSource | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  const refresh = async () => {
    if (!active || inFlight) return;
    inFlight = true;
    try {
      const items = await fetchAdminCollection<T>(collection, options);
      if (active) onData(items);
    } catch (err) {
      if (active && options?.onError) options.onError(err);
    } finally {
      inFlight = false;
    }
  };

  void refresh();

  const localListener: LocalInvalidationListener = (changedCol) => {
    if (changedCol === collection) void refresh();
  };
  localInvalidationListeners.add(localListener);

  void (async () => {
    if (!active || typeof window === "undefined" || typeof EventSource === "undefined") return;
    const token = await resolveAdminBearer(options?.bearerToken);
    if (!active || !token) return;
    try {
      const url = buildApiUrl(
        `/api/realtime/admin?collections=${encodeURIComponent(collection)}&token=${encodeURIComponent(token)}`,
        options?.baseUrl
      );
      eventSource = new EventSource(url);
      eventSource.addEventListener("domain_change", () => {
        void refresh();
      });
    } catch {
      // Fallback to polling
    }
  })();

  if (options?.pollFallbackMs && options.pollFallbackMs > 0) {
    pollTimer = setInterval(() => {
      void refresh();
    }, options.pollFallbackMs);
  }

  return () => {
    active = false;
    localInvalidationListeners.delete(localListener);
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };
}
