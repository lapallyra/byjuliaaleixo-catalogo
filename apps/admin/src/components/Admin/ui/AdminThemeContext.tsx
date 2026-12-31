import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../AuthProvider';

export type AdminThemeMode = 'clean' | 'dark';

const ADMIN_THEME_STORAGE_PREFIX = 'madrinha_admin_theme:';
const ADMIN_THEME_LAST_KEY = `${ADMIN_THEME_STORAGE_PREFIX}last`;

export function normalizeAdminTheme(raw: unknown): AdminThemeMode {
  return raw === 'dark' ? 'dark' : 'clean';
}

export function getAdminThemeStorageKey(userKey?: string | null): string {
  const clean = String(userKey || '').trim().toLowerCase();
  return clean ? `${ADMIN_THEME_STORAGE_PREFIX}${clean}` : ADMIN_THEME_LAST_KEY;
}

export function readStoredAdminTheme(userKey?: string | null): AdminThemeMode {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'clean';
    if (userKey) {
      const userVal = window.localStorage.getItem(getAdminThemeStorageKey(userKey));
      if (userVal === 'clean' || userVal === 'dark') return userVal;
    }
    const lastVal = window.localStorage.getItem(ADMIN_THEME_LAST_KEY);
    if (lastVal === 'clean' || lastVal === 'dark') return lastVal;
  } catch {
    // localStorage pode estar indisponível em contextos restritos
  }
  return 'clean';
}

export function persistAdminTheme(theme: AdminThemeMode, userKey?: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const normalized = normalizeAdminTheme(theme);
    window.localStorage.setItem(ADMIN_THEME_LAST_KEY, normalized);
    if (userKey) {
      window.localStorage.setItem(getAdminThemeStorageKey(userKey), normalized);
    }
  } catch {
    // falha silenciosa em modo privado/sem cota
  }
}

export interface AdminThemeContextValue {
  theme: AdminThemeMode;
  isDark: boolean;
  setTheme: (next: AdminThemeMode) => void;
  toggleTheme: () => void;
}

const AdminThemeContext = createContext<AdminThemeContextValue>({
  theme: 'clean',
  isDark: false,
  setTheme: () => {},
  toggleTheme: () => {},
});

export const AdminThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, user } = useAuth();
  const userKey = useMemo(() => {
    const uid = firebaseUser?.uid || (user as { id?: string; uid?: string } | null)?.uid || (user as { id?: string } | null)?.id;
    const email = firebaseUser?.email || (user as { email?: string } | null)?.email;
    return uid || email || null;
  }, [firebaseUser?.uid, firebaseUser?.email, user]);

  const [theme, setThemeState] = useState<AdminThemeMode>(() => readStoredAdminTheme(userKey));

  // Re-hidrata a preferência específica do usuário autenticado quando o login carrega
  useEffect(() => {
    setThemeState(readStoredAdminTheme(userKey));
  }, [userKey]);

  // Mantém o tema sincronizado entre abas abertas e no aplicativo PWA
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (!event.key || !event.key.startsWith(ADMIN_THEME_STORAGE_PREFIX)) return;
      const targetKey = getAdminThemeStorageKey(userKey);
      if (event.key === targetKey || event.key === ADMIN_THEME_LAST_KEY) {
        setThemeState(normalizeAdminTheme(event.newValue));
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [userKey]);

  // Aplica o atributo exclusivamente enquanto o ADMIN está montado (nunca vaza ao SITE)
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.dataset.adminTheme = theme;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    const previousMetaColor = metaTheme?.getAttribute('content') ?? null;
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#071326' : '#0F2C59');
    }
    return () => {
      delete document.body.dataset.adminTheme;
      if (metaTheme && previousMetaColor !== null) {
        metaTheme.setAttribute('content', previousMetaColor);
      }
    };
  }, [theme]);

  const setTheme = useCallback(
    (next: AdminThemeMode) => {
      const normalized = normalizeAdminTheme(next);
      setThemeState(normalized);
      persistAdminTheme(normalized, userKey);
    },
    [userKey]
  );

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: AdminThemeMode = prev === 'clean' ? 'dark' : 'clean';
      persistAdminTheme(next, userKey);
      return next;
    });
  }, [userKey]);

  const value = useMemo<AdminThemeContextValue>(
    () => ({
      theme,
      isDark: theme === 'dark',
      setTheme,
      toggleTheme,
    }),
    [theme, setTheme, toggleTheme]
  );

  return (
    <AdminThemeContext.Provider value={value}>
      {children}
    </AdminThemeContext.Provider>
  );
};

export function useAdminTheme(): AdminThemeContextValue {
  return useContext(AdminThemeContext);
}
