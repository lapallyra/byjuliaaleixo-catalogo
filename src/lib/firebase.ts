import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signOut } from 'firebase/auth';
import { initializeFirestore, getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { getFunctions } from 'firebase/functions';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const db = (() => {
  try {
    return initializeFirestore(
      app,
      { useFetchStreams: false } as any,
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
})();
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

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}
