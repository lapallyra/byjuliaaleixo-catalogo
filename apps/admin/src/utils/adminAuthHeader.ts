import { auth } from '../lib/firebase';
import { configureAdminTokenProvider } from '@lapallyra/api-client';

let inMemoryAdminToken: string | null = null;

/**
 * Stores the current verified admin session token in memory only (never in Web Storage).
 */
export function setInMemoryAdminToken(token: string | null): void {
  inMemoryAdminToken = token && token.trim() ? token.trim() : null;
}

/**
 * Returns the active Bearer token for protected Admin API requests.
 * Prefers the server-issued verified admin session token (which carries PIN elevation & RBAC),
 * falling back to a fresh Firebase ID token when the session is being established.
 */
export async function getAdminBearerToken(): Promise<string | null> {
  if (inMemoryAdminToken) {
    return inMemoryAdminToken;
  }
  if (auth.currentUser) {
    try {
      return await auth.currentUser.getIdToken();
    } catch {
      return null;
    }
  }
  return null;
}

configureAdminTokenProvider(getAdminBearerToken);

/**
 * Resolves a Bearer authorization header for protected admin API requests.
 */
export async function getAdminAuthHeaders(includeJson = false): Promise<HeadersInit> {
  const headers: Record<string, string> = {};
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }

  const token = await getAdminBearerToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return headers;
}
