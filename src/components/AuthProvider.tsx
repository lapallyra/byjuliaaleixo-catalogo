import React, { createContext, useContext, useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { User, onIdTokenChanged } from 'firebase/auth';
import { auth, db } from '../lib/firebase';
import { collection, query, where, getDocs, limit } from 'firebase/firestore';
import { AdminUser, UserRole } from '../types';
import { setInMemoryAdminToken } from '../utils/adminAuthHeader';
import { getCurrentAdminDisplayName, setAdminDirectoryCache } from '../utils/actorDisplay';

export const AUTHORIZED_ADMIN_EMAILS = ['juualleixo@gmail.com', 'lapallyra@gmail.com'] as const;

export function isAuthorizedAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return (AUTHORIZED_ADMIN_EMAILS as readonly string[]).includes(email.trim().toLowerCase());
}

interface AuthContextType {
  user: User | null;
  firebaseUser: User | null;
  loading: boolean;
  isAdmin: boolean;
  isFirebaseAdmin: boolean;
  adminToken: string | null;
  // [TEMPORÁRIO PARA TESTE] Flag indicando sessão temporária exclusiva de desenvolvimento local
  isTempTestSession: boolean;
  clearAdminSession: () => void;
  role: UserRole | null;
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
  isFirebaseAdmin: false,
  adminToken: null,
  isTempTestSession: false,
  clearAdminSession: () => {},
  role: null,
  adminUsers: [],
  displayName: 'Administrador',
  logout: () => {}
});

// ============================================================================
// [TEMPORÁRIO PARA TESTE] Mecanismo temporário e exclusivo de ambiente local/dev
// para testes automatizados em navegador headless. Remover após a validação.
// ============================================================================
const TEMP_ADMIN_TEST_STORAGE_KEY = 'temp_admin_test_session';

function canUseTempAdminTestAccess(): boolean {
  if (!import.meta.env.DEV) return false;
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1';
}

function createTempDevTestUser(): User {
  return {
    uid: 'temp-dev-test-uid',
    email: 'teste-local@localhost.dev',
    displayName: 'Teste Automatizado Local',
    emailVerified: true,
    isAnonymous: false,
    metadata: {} as any,
    providerData: [],
    refreshToken: '',
    tenantId: null,
    delete: async () => {},
    getIdToken: async () => 'temp-dev-test-token',
    getIdTokenResult: async () => ({} as any),
    reload: async () => {},
    toJSON: () => ({}),
    phoneNumber: null,
    photoURL: null,
    providerId: 'temp-dev-test',
  };
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  // [TEMPORÁRIO PARA TESTE] Estado isolado de sessão temporária local
  const [tempTestUser, setTempTestUser] = useState<User | null>(null);
  const tempTestUserRef = useRef<User | null>(null);
  tempTestUserRef.current = tempTestUser;
  const [tempTestBootstrapping, setTempTestBootstrapping] = useState<boolean>(() => {
    if (!canUseTempAdminTestAccess()) return false;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('temp_admin_test') === '0') {
        sessionStorage.removeItem(TEMP_ADMIN_TEST_STORAGE_KEY);
        return false;
      }
      return (
        params.get('temp_admin_test') === '1' ||
        sessionStorage.getItem(TEMP_ADMIN_TEST_STORAGE_KEY) === '1'
      );
    } catch {
      return false;
    }
  });
  const [adminToken, setAdminToken] = useState<string | null>(() => {
    clearLegacyAdminStorage();
    clearMasterLoggedFlag();
    return null;
  });
  const [loading, setLoading] = useState(true);
  const [authInitialized, setAuthInitialized] = useState(false);
  const [role, setRole] = useState<UserRole | null>(null);

  useEffect(() => {
    setInMemoryAdminToken(adminToken);
  }, [adminToken]);

  const clearAdminSession = useCallback(() => {
    clearLegacyAdminStorage();
    try {
      sessionStorage.removeItem(TEMP_ADMIN_TEST_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
    setTempTestUser(null);
    setAdminToken(null);
  }, []);

  // [TEMPORÁRIO PARA TESTE] Ativação da sessão temporária apenas em localhost + DEV
  useEffect(() => {
    if (!tempTestBootstrapping || !canUseTempAdminTestAccess()) {
      setTempTestBootstrapping(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/admin/dev-test-session', {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
        });
        const data = await res.json().catch(() => null);
        if (!cancelled && res.ok && data?.success && typeof data?.token === 'string') {
          try {
            sessionStorage.setItem(TEMP_ADMIN_TEST_STORAGE_KEY, '1');
          } catch {
            // Ignore storage errors
          }
          setTempTestUser(createTempDevTestUser());
          setAdminToken(data.token);
          setRole('ADMINISTRADOR');
        } else if (!cancelled) {
          try {
            sessionStorage.removeItem(TEMP_ADMIN_TEST_STORAGE_KEY);
          } catch {
            // Ignore
          }
        }
      } catch (err) {
        console.warn('[TEMP TEST] Falha ao iniciar sessão temporária local:', err);
      } finally {
        if (!cancelled) {
          setTempTestBootstrapping(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [tempTestBootstrapping]);

  useEffect(() => {
    const handleSessionExpired = () => {
      clearLegacyAdminStorage();
      clearMasterLoggedFlag();
      if (auth.currentUser && isAuthorizedAdminEmail(auth.currentUser.email)) {
        void auth.currentUser
          .getIdToken(true)
          .then((freshToken) => setAdminToken(freshToken))
          .catch(() => setAdminToken(null));
      } else {
        setTempTestUser(null);
        setAdminToken(null);
      }
    };

    window.addEventListener('admin-session-expired', handleSessionExpired);
    return () => {
      window.removeEventListener('admin-session-expired', handleSessionExpired);
    };
  }, []);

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
      console.log('[Auth] Auth state changed:', firebaseUser ? `${firebaseUser.email} (UID: ${firebaseUser.uid})` : 'No user');

      if (!isMounted) return;

      setUser(firebaseUser);
      setLoading(false);
      setAuthInitialized(true);

      if (firebaseUser?.email) {
        const lowerEmail = firebaseUser.email.toLowerCase();
        if (isAuthorizedAdminEmail(lowerEmail)) {
          setRole('ADMINISTRADOR');
          try {
            const idToken = await firebaseUser.getIdToken();
            if (isMounted) {
              setAdminToken(idToken);
            }
          } catch (tokenErr) {
            console.warn('[Auth] Falha ao obter Firebase ID token:', tokenErr);
            if (isMounted) {
              setAdminToken(null);
            }
          }
          return;
        }

        // Not an authorized admin email: ensure no admin token is set
        setAdminToken(null);
        try {
          const q = query(collection(db, 'admin_users'), where('email', '==', lowerEmail), limit(1));
          const querySnapshot = await getDocs(q);

          if (!isMounted) return;
          if (!querySnapshot.empty) {
            const userData = querySnapshot.docs[0].data();
            if (userData.active && userData.role !== 'ADMINISTRADOR') {
              setRole(userData.role as UserRole);
            } else {
              setRole(null);
            }
          } else {
            setRole(null);
          }
        } catch (error) {
          console.warn('Error fetching user role:', error);
          if (isMounted) {
            setRole(null);
          }
        }
      } else {
        setAdminToken((prev) => (tempTestUserRef.current ? prev : null));
        setRole((prev) => (tempTestUserRef.current ? prev : null));
      }
    });

    return () => {
      isMounted = false;
      window.clearTimeout(initSafetyTimer);
      unsubscribe();
    };
  }, []);

  const effectiveUser = user || tempTestUser;
  const effectiveRole: UserRole | null = user ? role : tempTestUser ? 'ADMINISTRADOR' : null;
  const isTempTestSession = Boolean(!user && tempTestUser && canUseTempAdminTestAccess());
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([]);

  useEffect(() => {
    let active = true;
    const canReadDirectory = Boolean(
      effectiveUser && (effectiveRole === 'ADMINISTRADOR' || effectiveRole === 'ATENDIMENTO' || effectiveRole === 'PRODUCAO' || effectiveRole === 'FINANCEIRO')
    );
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
  }, [effectiveUser, effectiveRole]);

  const displayName = useMemo(
    () => getCurrentAdminDisplayName(effectiveUser, adminUsers),
    [effectiveUser, adminUsers]
  );

  const isFirebaseAdmin = useMemo(() => {
    if (isTempTestSession) return true;
    return Boolean(user && isAuthorizedAdminEmail(user.email) && effectiveRole === 'ADMINISTRADOR');
  }, [user, effectiveRole, isTempTestSession]);

  const activeUser = effectiveUser;
  const activeRole = effectiveRole;
  const isAdmin = isFirebaseAdmin;

  const logout = useCallback(async () => {
    console.log('[Auth] Initiating logout');
    clearMasterLoggedFlag();
    clearLegacyAdminStorage();
    try {
      sessionStorage.removeItem(TEMP_ADMIN_TEST_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    setTempTestUser(null);
    setAdminToken(null);
    try {
      await auth.signOut();
    } catch (error) {
      console.error('[Auth] Logout error:', error);
    }
    setUser(null);
    window.location.href = '/';
  }, []);

  const contextValue = useMemo(() => ({
    user: activeUser,
    firebaseUser: effectiveUser,
    loading: !authInitialized || loading || tempTestBootstrapping,
    isAdmin,
    isFirebaseAdmin,
    adminToken,
    isTempTestSession,
    clearAdminSession,
    role: activeRole,
    adminUsers,
    displayName,
    logout
  }), [activeUser, effectiveUser, loading, tempTestBootstrapping, isAdmin, isFirebaseAdmin, adminToken, isTempTestSession, clearAdminSession, activeRole, adminUsers, displayName, authInitialized, logout]);

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
