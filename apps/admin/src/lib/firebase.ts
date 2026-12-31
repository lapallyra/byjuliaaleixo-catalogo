import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signOut } from 'firebase/auth';
import { getStorage } from 'firebase/storage';
import { getFunctions } from 'firebase/functions';
import firebaseConfig from '../../../../firebase-applet-config.json';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

/**
 * Legacy placeholder handle retained solely for call-site compatibility.
 * All database reads, writes, queries, and realtime updates now execute exclusively
 * through the backend API gateway (`DATA_SOURCE_MODE = firebase | postgres`).
 */
export const db: unknown = null;
export const auth = getAuth(app);
export const storage = getStorage(app);
export const functions = getFunctions(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account'
});

export const login = async () => {
  try {
    console.log('[Auth] Attempting login with popup');
    const result = await signInWithPopup(auth, googleProvider);
    console.log('[Auth] Login success:', result.user.email);
    return result.user;
  } catch (error: any) {
    console.error('[Auth] Login error details:', {
      code: error.code,
      message: error.message,
      name: error.name
    });
    throw error;
  }
};

export const loginWithRedirect = () => {
  console.log('[Auth] Attempting login with redirect');
  return signInWithRedirect(auth, googleProvider);
};

export const checkRedirectLoginResult = async () => {
  const result = await getRedirectResult(auth);
  return result?.user ?? null;
};

export const logout = () => signOut(auth);
