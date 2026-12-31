const STORAGE_KEY_PREFIX = "madrinha_checkout_token:";
const LEGACY_INDEX_KEY = "madrinha_checkout_tokens_v1";

export function isValidCheckoutToken(token: unknown): token is string {
  if (typeof token !== "string") return false;
  const trimmed = token.trim().toLowerCase();
  return /^[0-9a-f]{32,128}$/.test(trimmed);
}

function normalizeRefKey(orderIdOrCode: string): string {
  return String(orderIdOrCode || "").trim().toUpperCase();
}

export function extractCheckoutTokenFromSearch(searchStr?: string): string {
  try {
    const rawSearch =
      typeof searchStr === "string"
        ? searchStr
        : typeof window !== "undefined"
          ? window.location.search
          : "";
    if (!rawSearch) return "";
    const params = new URLSearchParams(rawSearch);
    const candidate = (params.get("t") || params.get("checkoutToken") || "").trim().toLowerCase();
    return isValidCheckoutToken(candidate) ? candidate : "";
  } catch {
    return "";
  }
}

export function saveCheckoutToken(
  ref: { orderId?: string; code?: string } | string,
  token: string
): void {
  if (!isValidCheckoutToken(token) || typeof window === "undefined") return;
  const cleanToken = token.trim().toLowerCase();
  const keys: string[] = [];

  if (typeof ref === "string") {
    const k = normalizeRefKey(ref);
    if (k) keys.push(k);
  } else if (ref && typeof ref === "object") {
    if (ref.orderId) keys.push(normalizeRefKey(ref.orderId));
    if (ref.code) keys.push(normalizeRefKey(ref.code));
  }

  const uniqueKeys = Array.from(new Set(keys.filter(Boolean)));
  for (const key of uniqueKeys) {
    try {
      sessionStorage.setItem(`${STORAGE_KEY_PREFIX}${key}`, cleanToken);
    } catch {
      // ignore storage errors
    }
    try {
      const rawMap = localStorage.getItem(LEGACY_INDEX_KEY);
      const map: Record<string, string> = rawMap ? JSON.parse(rawMap) : {};
      map[key] = cleanToken;
      // Keep bounded to the last 25 orders to avoid unbounded growth
      const entries = Object.entries(map);
      const bounded = entries.length > 25 ? Object.fromEntries(entries.slice(-25)) : map;
      localStorage.setItem(LEGACY_INDEX_KEY, JSON.stringify(bounded));
    } catch {
      // ignore storage errors
    }
  }
}

export function getCheckoutToken(orderIdOrCode: string): string {
  const key = normalizeRefKey(orderIdOrCode);
  if (!key || typeof window === "undefined") return "";

  try {
    const fromSession = sessionStorage.getItem(`${STORAGE_KEY_PREFIX}${key}`) || "";
    if (isValidCheckoutToken(fromSession)) {
      return fromSession.trim().toLowerCase();
    }
  } catch {
    // ignore storage errors
  }

  try {
    const rawMap = localStorage.getItem(LEGACY_INDEX_KEY);
    if (rawMap) {
      const parsed = JSON.parse(rawMap);
      const candidate = parsed && typeof parsed === "object" ? parsed[key] : "";
      if (isValidCheckoutToken(candidate)) {
        return candidate.trim().toLowerCase();
      }
    }
  } catch {
    // ignore storage errors
  }

  return "";
}

export function resolveCheckoutTokenForOrder(
  orderIdOrCode?: string,
  searchStr?: string
): string {
  const fromUrl = extractCheckoutTokenFromSearch(searchStr);
  if (fromUrl) {
    if (orderIdOrCode) {
      saveCheckoutToken(orderIdOrCode, fromUrl);
    }
    return fromUrl;
  }
  if (orderIdOrCode) {
    return getCheckoutToken(orderIdOrCode);
  }
  return "";
}

export function generateStrongIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `chk_${crypto.randomUUID().replace(/-/g, "")}`;
  }
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `chk_${hex}`;
  }
  return `chk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}_${Math.random().toString(36).slice(2, 10)}`;
}

const PENDING_IDEMPOTENCY_STORAGE_KEY = "madrinha_pending_checkout_idempotency_key";

export function getOrCreatePendingIdempotencyKey(): string {
  if (typeof window !== "undefined") {
    try {
      const existing = (sessionStorage.getItem(PENDING_IDEMPOTENCY_STORAGE_KEY) || "").trim();
      if (existing.length >= 20 && existing.length <= 128) {
        return existing;
      }
    } catch {
      // ignore storage errors
    }
  }
  const fresh = generateStrongIdempotencyKey();
  if (typeof window !== "undefined") {
    try {
      sessionStorage.setItem(PENDING_IDEMPOTENCY_STORAGE_KEY, fresh);
    } catch {
      // ignore storage errors
    }
  }
  return fresh;
}

export function clearPendingIdempotencyKey(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(PENDING_IDEMPOTENCY_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

