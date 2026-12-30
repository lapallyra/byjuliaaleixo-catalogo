import React, { createContext, useContext, useEffect, useState, useMemo, useCallback } from 'react';
import { User, onIdTokenChanged } from 'firebase/auth';
import { auth, db } from '../lib/firebase';
import { collection, query, where, getDocs, limit } from 'firebase/firestore';
import { AdminUser, UserRole } from '../types';
import { setInMemoryAdminToken } from '../utils/adminAuthHeader';
import { getCurrentAdminDisplayName, setAdminDirectoryCache } from '../utils/actorDisplay';
import { lockOfflineKey } from '../services/adminOfflineStore';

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
  clearAdminSession: () => {},
  role: null,
  adminUsers: [],
  displayName: 'Administrador',
  logout: () => {}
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

  useEffect(() => {
    setInMemoryAdminToken(adminToken);
  }, [adminToken]);

  const clearAdminSession = useCallback(() => {
    clearLegacyAdminStorage();
    setAdminToken(null);
  }, []);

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
        setAdminToken(null);
        setRole(null);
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
    const canReadDirectory = Boolean(
      user && (role === 'ADMINISTRADOR' || role === 'ATENDIMENTO' || role === 'PRODUCAO' || role === 'FINANCEIRO')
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
  }, [user, role]);

  const displayName = useMemo(
    () => getCurrentAdminDisplayName(user, adminUsers),
    [user, adminUsers]
  );

  const isFirebaseAdmin = useMemo(() => {
    return Boolean(user && isAuthorizedAdminEmail(user.email) && role === 'ADMINISTRADOR');
  }, [user, role]);

  const isAdmin = isFirebaseAdmin;

  const logout = useCallback(async () => {
    console.log('[Auth] Initiating logout');
    clearMasterLoggedFlag();
    clearLegacyAdminStorage();
    lockOfflineKey();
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
    user,
    firebaseUser: user,
    loading: !authInitialized || loading,
    isAdmin,
    isFirebaseAdmin,
    adminToken,
    clearAdminSession,
    role,
    adminUsers,
    displayName,
    logout
  }), [user, loading, isAdmin, isFirebaseAdmin, adminToken, clearAdminSession, role, adminUsers, displayName, authInitialized, logout]);

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
