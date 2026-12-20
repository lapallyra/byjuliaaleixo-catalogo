import { auth } from '../lib/firebase';

let inMemoryAdminToken: string | null = null;

/**
 * Stores the current verified admin session token in memory only (never in Web Storage).
 */
export function setInMemoryAdminToken(token: string | null): void {
  inMemoryAdminToken = token && token.trim() ? token.trim() : null;
}

/**
 * Resolves a Bearer authorization header for protected admin API requests.
 * Prefers a fresh Firebase ID token from the signed-in Google user, falling back
 * to the in-memory admin session token (used during local dev verification).
 */
export async function getAdminAuthHeaders(includeJson = false): Promise<HeadersInit> {
  const headers: Record<string, string> = {};
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }

  let token: string | null = null;
  if (auth.currentUser) {
    try {
      token = await auth.currentUser.getIdToken();
    } catch {
      token = inMemoryAdminToken;
    }
  } else {
    token = inMemoryAdminToken;
  }

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return headers;
}
