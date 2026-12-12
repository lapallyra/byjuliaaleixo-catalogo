import React, { createContext, useContext, useEffect, useState, useMemo, useRef } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth, db } from '../lib/firebase';
import { collection, query, where, getDocs, limit } from 'firebase/firestore';
import { UserRole } from '../types';

interface PinVerificationResult {
  ok: boolean;
  error?: string;
  isConnectionError?: boolean;
}

interface AuthContextType {
  user: User | null;
  firebaseUser: User | null;
  loading: boolean;
  isAdmin: boolean;
  isFirebaseAdmin: boolean;
  isPinVerified: boolean;
  adminToken: string | null;
  // [TEMPORÁRIO PARA TESTE] Flag indicando sessão temporária exclusiva de desenvolvimento local
  isTempTestSession: boolean;
  verifyAdminPin: (pin: string) => Promise<PinVerificationResult>;
  clearAdminSession: () => void;
  role: UserRole | null;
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

function readMasterLoggedFlag(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(MASTER_LOGGED_STORAGE_KEY) === 'true';
  } catch {
    return false;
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
  isPinVerified: false,
  adminToken: null,
  isTempTestSession: false,
  verifyAdminPin: async () => ({ ok: false }),
  clearAdminSession: () => {},
  role: null,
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

export const MASTER_USER: User = {
  uid: 'master-byjuliaaleixo-uid',
  email: 'byjuliaaleixo@gmail.com',
  displayName: 'Júlia Aleixo',
  emailVerified: true,
  isAnonymous: false,
  metadata: {} as any,
  providerData: [],
  refreshToken: '',
  tenantId: null,
  delete: async () => {},
  getIdToken: async () => 'mock-token',
  getIdTokenResult: async () => ({} as any),
  reload: async () => {},
  toJSON: () => ({}),
  phoneNumber: null,
  photoURL: null,
  providerId: 'custom'
};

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

  const isPinVerified = useMemo(() => Boolean(adminToken), [adminToken]);

  // Fallback admin emails if not found in db
  const ADMIN_EMAILS = ['juualleixo@gmail.com', 'lapallyra@gmail.com', 'byjuliaaleixo@gmail.com'];

  const clearAdminSession = () => {
    clearLegacyAdminStorage();
    try {
      sessionStorage.removeItem(TEMP_ADMIN_TEST_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
    setTempTestUser(null);
    setAdminToken(null);
  };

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
      setTempTestUser(null);
      setAdminToken(null);
    };

    window.addEventListener('admin-session-expired', handleSessionExpired);
    return () => {
      window.removeEventListener('admin-session-expired', handleSessionExpired);
    };
  }, []);

  useEffect(() => {
    console.log('[Auth] Initializing onAuthStateChanged');
    const initSafetyTimer = window.setTimeout(() => {
      setLoading(false);
      setAuthInitialized(true);
    }, 2000);

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      window.clearTimeout(initSafetyTimer);
      console.log('[Auth] Auth state changed:', firebaseUser ? `${firebaseUser.email} (UID: ${firebaseUser.uid})` : 'No user');
      
      setUser(firebaseUser);
      setLoading(false);
      setAuthInitialized(true);
      
      if (firebaseUser?.email) {
        const lowerEmail = firebaseUser.email.toLowerCase();
        if (ADMIN_EMAILS.includes(lowerEmail)) {
          setRole('ADMINISTRADOR');
          return;
        }
        try {
          const q = query(collection(db, 'admin_users'), where('email', '==', lowerEmail), limit(1));
          const querySnapshot = await getDocs(q);
          
          if (!querySnapshot.empty) {
            const userData = querySnapshot.docs[0].data();
            if (userData.active) {
              setRole(userData.role as UserRole);
            } else {
              setRole(null); // Inactive
            }
          } else {
            setRole(null);
          }
        } catch (error) {
          console.warn("Error fetching user role:", error);
          setRole(null);
        }
      } else {
        setRole((prev) => (tempTestUserRef.current ? prev : null));
      }
    });

    return () => {
      window.clearTimeout(initSafetyTimer);
      unsubscribe();
    };
  }, []);

  const effectiveUser = user || tempTestUser;
  const effectiveRole: UserRole | null = user ? role : tempTestUser ? 'ADMINISTRADOR' : null;
  const isTempTestSession = Boolean(!user && tempTestUser && canUseTempAdminTestAccess());

  const isFirebaseAdmin = useMemo(() => {
    return Boolean(effectiveUser && effectiveRole === 'ADMINISTRADOR');
  }, [effectiveUser, effectiveRole]);

  const activeUser = effectiveUser;
  const activeRole = effectiveRole;
  const isAdmin = isFirebaseAdmin;

  const verifyAdminPin = async (pin: string): Promise<PinVerificationResult> => {
    const cleanPin = pin.replace(/\s+/g, '');
    if (!cleanPin) {
      return { ok: false, error: 'Digite o código único de liberação.' };
    }

    const executeSessionRequest = async (): Promise<Response> => {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 25000);
      try {
        return await fetch('/api/admin/session', {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ pin: cleanPin }),
          signal: controller.signal,
        });
      } finally {
        window.clearTimeout(timeoutId);
      }
    };

    try {
      let response: Response | null = null;
      let lastError: unknown = null;

      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await executeSessionRequest();
          if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < 2) {
            await new Promise((resolve) => window.setTimeout(resolve, 400 * (attempt + 1)));
            continue;
          }
          response = res;
          break;
        } catch (attemptError) {
          lastError = attemptError;
          console.warn(`[Auth] Tentativa ${attempt + 1} de /api/admin/session falhou:`, attemptError);
          if (attempt < 2) {
            await new Promise((resolve) => window.setTimeout(resolve, 400 * (attempt + 1)));
          }
        }
      }

      if (!response) {
        throw lastError ?? new Error('Falha de rede ao conectar em /api/admin/session');
      }

      const rawText = await response.text().catch(() => '');
      let data: { success?: boolean; token?: string; error?: string } | null = null;
      if (rawText) {
        try {
          data = JSON.parse(rawText);
        } catch {
          data = null;
        }
      }

      if (response.ok && data?.success && typeof data?.token === 'string') {
        clearLegacyAdminStorage();
        setAdminToken(data.token);
        return { ok: true };
      }

      if (typeof data?.error === 'string' && data.error.trim()) {
        return {
          ok: false,
          error: data.error,
        };
      }

      if (!data || response.status >= 500 || response.status === 404) {
        return {
          ok: false,
          error: `Serviço de autenticação indisponível no momento (HTTP ${response.status}). Tente novamente em instantes.`,
          isConnectionError: true,
        };
      }

      return {
        ok: false,
        error: 'Código único inválido. Digite o código secreto correto de liberação.',
      };
    } catch (error) {
      console.error('[Auth] Erro ao validar PIN no backend:', error);

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return {
          ok: false,
          error: 'Você parece estar offline. Verifique sua conexão com a internet e tente novamente.',
          isConnectionError: true,
        };
      }

      try {
        const probe = await fetch('/api/health', {
          method: 'GET',
          credentials: 'include',
          redirect: 'manual',
          cache: 'no-store',
        });
        if (probe.type === 'opaqueredirect' || (probe.status >= 300 && probe.status < 400)) {
          return {
            ok: false,
            error: 'A sessão da página expirou. Recarregue a página e digite o código novamente.',
            isConnectionError: true,
          };
        }
      } catch {
        // Ignore probe errors and return standard connection error below
      }

      return {
        ok: false,
        error: 'Não foi possível validar o código agora. Verifique sua conexão e tente novamente.',
        isConnectionError: true,
      };
    }
  };

  const logout = async () => {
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
  };

  const contextValue = useMemo(() => ({
    user: activeUser,
    firebaseUser: effectiveUser,
    loading: !authInitialized || loading || tempTestBootstrapping,
    isAdmin,
    isFirebaseAdmin,
    isPinVerified,
    adminToken,
    isTempTestSession,
    verifyAdminPin,
    clearAdminSession,
    role: activeRole,
    logout
  }), [activeUser, effectiveUser, loading, tempTestBootstrapping, isAdmin, isFirebaseAdmin, isPinVerified, adminToken, isTempTestSession, activeRole, authInitialized]);

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
