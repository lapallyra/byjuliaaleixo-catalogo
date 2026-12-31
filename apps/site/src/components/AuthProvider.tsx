import React, { createContext, useContext, useEffect, useState, useMemo, useCallback } from 'react';
import { User, onIdTokenChanged } from 'firebase/auth';
import { auth } from '../lib/firebase';
import type { AdminModule, PermissionAction, UserRole } from '@lapallyra/contracts';

interface SiteAuthContextType {
  user: User | null;
  firebaseUser: User | null;
  loading: boolean;
  isAdmin: boolean;
  isStaff: boolean;
  isFirebaseAdmin: boolean;
  adminToken: string | null;
  clearAdminSession: () => void;
  role: UserRole | null;
  permissions: Partial<Record<AdminModule, PermissionAction[]>>;
  can: (module: AdminModule, action: PermissionAction) => boolean;
  pinConfigured: boolean;
  pinVerified: boolean;
  verifyAdminPin: (pin: string) => Promise<{ ok: boolean; error?: string }>;
  refreshAdminSession: () => Promise<boolean>;
  adminUsers: never[];
  displayName: string;
  logout: () => Promise<void>;
}

const EMPTY_PERMS: Partial<Record<AdminModule, PermissionAction[]>> = {};

const AuthContext = createContext<SiteAuthContextType>({
  user: null,
  firebaseUser: null,
  loading: true,
  isAdmin: false,
  isStaff: false,
  isFirebaseAdmin: false,
  adminToken: null,
  clearAdminSession: () => {},
  role: null,
  permissions: EMPTY_PERMS,
  can: () => false,
  pinConfigured: false,
  pinVerified: false,
  verifyAdminPin: async () => ({ ok: false }),
  refreshAdminSession: async () => false,
  adminUsers: [],
  displayName: 'Cliente',
  logout: async () => {},
});

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;
    const initTimer = window.setTimeout(() => {
      if (isMounted) setLoading(false);
    }, 1500);

    const unsubscribe = onIdTokenChanged(auth, (firebaseUser) => {
      window.clearTimeout(initTimer);
      if (!isMounted) return;
      setUser(firebaseUser);
      setLoading(false);
    });

    return () => {
      isMounted = false;
      window.clearTimeout(initTimer);
      unsubscribe();
    };
  }, []);

  const logout = useCallback(async () => {
    try {
      await auth.signOut();
    } catch (error) {
      console.error('[SiteAuth] Logout error:', error);
    }
    setUser(null);
  }, []);

  const contextValue = useMemo<SiteAuthContextType>(
    () => ({
      user,
      firebaseUser: user,
      loading,
      isAdmin: false,
      isStaff: false,
      isFirebaseAdmin: false,
      adminToken: null,
      clearAdminSession: () => {},
      role: null,
      permissions: EMPTY_PERMS,
      can: () => false,
      pinConfigured: false,
      pinVerified: false,
      verifyAdminPin: async () => ({ ok: false, error: 'Disponível apenas no painel administrativo.' }),
      refreshAdminSession: async () => false,
      adminUsers: [] as never[],
      displayName: user?.displayName?.trim() || 'Cliente',
      logout,
    }),
    [user, loading, logout]
  );

  return <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>;
};

export const useAuth = () => useContext(AuthContext);
