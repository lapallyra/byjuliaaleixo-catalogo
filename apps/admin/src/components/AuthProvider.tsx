import React, { createContext, useContext, useEffect, useState, useMemo, useCallback } from 'react';
import { User, onIdTokenChanged } from 'firebase/auth';
import { auth, db } from '../lib/firebase';
import { collection, query, where, getDocs, limit } from '../services/backendDataStore';
import { AdminUser, UserRole } from '@lapallyra/contracts';
import { setInMemoryAdminToken } from '../utils/adminAuthHeader';
import { getCurrentAdminDisplayName, setAdminDirectoryCache } from '@lapallyra/domain-rules';
import { lockOfflineKey } from '../services/adminOfflineStore';
import {
  getEffectivePermissions,
  hasPermission,
  isStaffRole,
  isSuperAdminEmail,
  normalizeStaffRole,
  SUPER_ADMIN_EMAILS,
  type AdminModule,
  type PermissionAction,
  type StaffRole,
} from '@lapallyra/contracts';
import {
  exchangeAdminSessionWithServer,
  refreshAdminSessionWithServer,
  revokeAdminSessionOnServer,
  verifyAdminPinOnServer,
} from '../lib/authProviderClient';

export const AUTHORIZED_ADMIN_EMAILS = SUPER_ADMIN_EMAILS;

export function isAuthorizedAdminEmail(email?: string | null): boolean {
  return isSuperAdminEmail(email);
}

interface AuthContextType {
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
  verifyAdminPin: (pin: string) => Promise<{
    ok: boolean;
    error?: string;
    code?: string;
    remainingAttempts?: number;
    retryAfterSeconds?: number;
  }>;
  refreshAdminSession: () => Promise<boolean>;
  adminUsers: AdminUser[];
  displayName: string;
  logout: () => void;
}

const LEGACY_ADMIN_PIN_STORAGE_KEY = 'byjuliaaleixo_admin_pin_ok';
const LEGACY_ADMIN_TOKEN_STORAGE_KEY = 'byjuliaaleixo_admin_token';
const LEGACY_ADMIN_TOKEN_EXP_STORAGE_KEY = 'byjuliaaleixo_admin_token_exp';
const MASTER_LOGGED_STORAGE_KEY = 'byjuliaaleixo_master_logged';

function clearLegacyAdminStorage(): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(LEGACY_ADMIN_PIN_STORAGE_KEY);
      sessionStorage.removeItem(LEGACY_ADMIN_TOKEN_STORAGE_KEY);
      sessionStorage.removeItem(LEGACY_ADMIN_TOKEN_EXP_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted iframe/privacy contexts
  }
}

function clearMasterLoggedFlag(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(MASTER_LOGGED_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  firebaseUser: null,
  loading: true,
  isAdmin: false,
  isStaff: false,
  isFirebaseAdmin: false,
  adminToken: null,
  clearAdminSession: () => {},
  role: null,
  permissions: {},
  can: () => false,
  pinConfigured: false,
  pinVerified: false,
  verifyAdminPin: async () => ({ ok: false, error: 'Sessão não inicializada.' }),
  refreshAdminSession: async () => false,
  adminUsers: [],
  displayName: 'Administrador',
  logout: () => {},
});

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(() => {
    clearLegacyAdminStorage();
    clearMasterLoggedFlag();
    return null;
  });
  const [loading, setLoading] = useState(true);
  const [authInitialized, setAuthInitialized] = useState(false);
  const [role, setRole] = useState<UserRole | null>(null);
  const [permissions, setPermissions] = useState<Partial<Record<AdminModule, PermissionAction[]>>>({});
  const [pinConfigured, setPinConfigured] = useState(false);
  const [pinVerified, setPinVerified] = useState(false);

  useEffect(() => {
    setInMemoryAdminToken(adminToken);
  }, [adminToken]);

  const clearAdminSession = useCallback(() => {
    clearLegacyAdminStorage();
    setAdminToken(null);
    setPinVerified(false);
  }, []);

  const refreshAdminSession = useCallback(async (): Promise<boolean> => {
    if (adminToken) {
      const refreshed = await refreshAdminSessionWithServer(adminToken);
      if (refreshed.ok && refreshed.token) {
        setAdminToken(refreshed.token);
        if (refreshed.role) setRole(refreshed.role);
        if (refreshed.permissions) setPermissions(refreshed.permissions);
        setPinVerified(Boolean(refreshed.pinVerified));
        return true;
      }
      if (refreshed.status === 401 || refreshed.status === 403) {
        clearAdminSession();
        if (refreshed.status === 403) {
          setRole(null);
          setPermissions({});
        }
        return false;
      }
    }

    if (auth.currentUser) {
      try {
        const freshIdToken = await auth.currentUser.getIdToken(true);
        const exchanged = await exchangeAdminSessionWithServer(freshIdToken, 'firebase');
        if (exchanged.ok && exchanged.token) {
          setAdminToken(exchanged.token);
          if (exchanged.role) setRole(exchanged.role);
          if (exchanged.permissions) setPermissions(exchanged.permissions);
          setPinConfigured(Boolean(exchanged.pinConfigured));
          setPinVerified(Boolean(exchanged.pinVerified));
          return true;
        }
        if (isAuthorizedAdminEmail(auth.currentUser.email) && exchanged.status !== 403) {
          setAdminToken(freshIdToken);
          return true;
        }
      } catch {
        setAdminToken(null);
      }
    }
    return false;
  }, [adminToken, clearAdminSession]);

  useEffect(() => {
    const handleSessionExpired = () => {
      clearLegacyAdminStorage();
      clearMasterLoggedFlag();
      void refreshAdminSession();
    };

    window.addEventListener('admin-session-expired', handleSessionExpired);
    return () => {
      window.removeEventListener('admin-session-expired', handleSessionExpired);
    };
  }, [refreshAdminSession]);

  useEffect(() => {
    console.log('[Auth] Initializing onIdTokenChanged');
    let isMounted = true;

    const initSafetyTimer = window.setTimeout(() => {
      if (isMounted) {
        setLoading(false);
        setAuthInitialized(true);
      }
    }, 2000);

    const unsubscribe = onIdTokenChanged(auth, async (firebaseUser) => {
      window.clearTimeout(initSafetyTimer);
      console.log(
        '[Auth] Auth state changed:',
        firebaseUser ? `${firebaseUser.email} (UID: ${firebaseUser.uid})` : 'No user'
      );

      if (!isMounted) return;

      setUser(firebaseUser);

      if (!firebaseUser?.email) {
        setAdminToken(null);
        setRole(null);
        setPermissions({});
        setPinConfigured(false);
        setPinVerified(false);
        setLoading(false);
        setAuthInitialized(true);
        return;
      }

      const lowerEmail = firebaseUser.email.trim().toLowerCase();
      let idToken: string | null = null;
      try {
        idToken = await firebaseUser.getIdToken();
      } catch (tokenErr) {
        console.warn('[Auth] Falha ao obter Firebase ID token:', tokenErr);
      }

      if (!isMounted) return;

      // 1. Validate against centralized server session + RBAC when backend is reachable
      if (idToken) {
        const sessionResult = await exchangeAdminSessionWithServer(idToken, 'firebase');
        if (!isMounted) return;

        if (sessionResult.ok && sessionResult.role) {
          setRole(sessionResult.role);
          setPermissions(sessionResult.permissions || getEffectivePermissions(sessionResult.role));
          setAdminToken(sessionResult.token || idToken);
          setPinConfigured(Boolean(sessionResult.pinConfigured));
          setPinVerified(Boolean(sessionResult.pinVerified));
          setLoading(false);
          setAuthInitialized(true);
          return;
        }

        // Explicit server rejection (deactivated account or non-admin user)
        if (sessionResult.status === 401 || sessionResult.status === 403) {
          setRole(null);
          setPermissions({});
          setAdminToken(null);
          setPinVerified(false);
          setLoading(false);
          setAuthInitialized(true);
          return;
        }
      }

      // 2. Fallback when server session secret isn't configured (503) or offline preview:
      // Preserve super-admins and Firestore active staff roles cleanly
      if (isAuthorizedAdminEmail(lowerEmail)) {
        const fallbackRole: StaffRole = 'ADMINISTRADOR';
        setRole(fallbackRole);
        setPermissions(getEffectivePermissions(fallbackRole));
        setAdminToken(idToken);
        setLoading(false);
        setAuthInitialized(true);
        return;
      }

      try {
        const q = query(collection(db, 'admin_users'), where('email', '==', lowerEmail), limit(1));
        const querySnapshot = await getDocs(q);
        if (!isMounted) return;

        if (!querySnapshot.empty) {
          const userData = querySnapshot.docs[0].data();
          const staffRole = normalizeStaffRole(userData.role);
          if (userData.active === true && staffRole) {
            setRole(staffRole);
            setPermissions(getEffectivePermissions(staffRole));
            setAdminToken(idToken);
          } else {
            setRole(null);
            setPermissions({});
            setAdminToken(null);
          }
        } else {
          setRole(null);
          setPermissions({});
          setAdminToken(null);
        }
      } catch (error) {
        console.warn('Error fetching user role:', error);
        if (isMounted) {
          setRole(null);
          setPermissions({});
          setAdminToken(null);
        }
      } finally {
        if (isMounted) {
          setLoading(false);
          setAuthInitialized(true);
        }
      }
    });

    return () => {
      isMounted = false;
      window.clearTimeout(initSafetyTimer);
      unsubscribe();
    };
  }, []);

  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([]);

  useEffect(() => {
    let active = true;
    const canReadDirectory = Boolean(user && isStaffRole(role));
    if (!canReadDirectory) {
      setAdminUsers([]);
      setAdminDirectoryCache([]);
      return () => {
        active = false;
      };
    }

    const loadDirectory = async () => {
      try {
        const snap = await getDocs(query(collection(db, 'admin_users'), limit(100)));
        if (!active) return;
        const rows = snap.docs.map((docSnap) => ({
          id: docSnap.id,
          ...(docSnap.data() as Omit<AdminUser, 'id'>),
        }));
        setAdminUsers(rows);
        setAdminDirectoryCache(rows);
      } catch (err) {
        console.warn('[Auth] Não foi possível carregar diretório de usuários admin:', err);
      }
    };

    void loadDirectory();
    return () => {
      active = false;
    };
  }, [user, role]);

  const displayName = useMemo(
    () => getCurrentAdminDisplayName(user, adminUsers),
    [user, adminUsers]
  );

  const isStaff = useMemo(() => {
    return Boolean(user && isStaffRole(role));
  }, [user, role]);

  const isAdmin = useMemo(() => {
    return Boolean(user && (role === 'ADMINISTRADOR' || isAuthorizedAdminEmail(user.email)) && isStaff);
  }, [user, role, isStaff]);

  const isFirebaseAdmin = isStaff;

  const can = useCallback(
    (module: AdminModule, action: PermissionAction): boolean => {
      if (!isStaff || !isStaffRole(role)) return false;
      const explicit = permissions[module];
      if (Array.isArray(explicit)) {
        return explicit.includes(action);
      }
      return hasPermission(role, module, action);
    },
    [isStaff, role, permissions]
  );

  const verifyAdminPin = useCallback(
    async (pin: string) => {
      if (!adminToken) {
        return { ok: false, error: 'Sessão administrativa ausente.' };
      }
      const res = await verifyAdminPinOnServer(adminToken, pin);
      if (res.ok) {
        if (res.token) setAdminToken(res.token);
        setPinVerified(true);
      }
      return res;
    },
    [adminToken]
  );

  const logout = useCallback(async () => {
    console.log('[Auth] Initiating logout');
    clearMasterLoggedFlag();
    clearLegacyAdminStorage();
    await revokeAdminSessionOnServer(adminToken);
    lockOfflineKey();
    setAdminToken(null);
    setRole(null);
    setPermissions({});
    setPinVerified(false);
    try {
      await auth.signOut();
    } catch (error) {
      console.error('[Auth] Logout error:', error);
    }
    setUser(null);
    window.location.href = '/';
  }, [adminToken]);

  const contextValue = useMemo(
    () => ({
      user,
      firebaseUser: user,
      loading: !authInitialized || loading,
      isAdmin,
      isStaff,
      isFirebaseAdmin,
      adminToken,
      clearAdminSession,
      role,
      permissions,
      can,
      pinConfigured,
      pinVerified,
      verifyAdminPin,
      refreshAdminSession,
      adminUsers,
      displayName,
      logout,
    }),
    [
      user,
      loading,
      isAdmin,
      isStaff,
      isFirebaseAdmin,
      adminToken,
      clearAdminSession,
      role,
      permissions,
      can,
      pinConfigured,
      pinVerified,
      verifyAdminPin,
      refreshAdminSession,
      adminUsers,
      displayName,
      authInitialized,
      logout,
    ]
  );

  return <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>;
};

export const useAuth = () => useContext(AuthContext);
