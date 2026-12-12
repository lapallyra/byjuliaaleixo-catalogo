import React from 'react';
import { useLocation, Navigate } from 'react-router-dom';
import { useAuth } from './AuthProvider';
import { checkIsAdminDomain } from '../lib/utils';
import { LoadingScreen } from './LoadingScreen';

export const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, isFirebaseAdmin, isPinVerified, loading } = useAuth();
  const location = useLocation();

  React.useEffect(() => {
    console.log('[Guard] ProtectedRoute State:', { 
      path: location.pathname, 
      loading, 
      authenticated: !!firebaseUser, 
      isFirebaseAdmin,
      isPinVerified,
      userEmail: firebaseUser?.email 
    });
  }, [location.pathname, loading, firebaseUser, isFirebaseAdmin, isPinVerified]);

  if (loading) {
    return <LoadingScreen />;
  }

  if (!firebaseUser || !isFirebaseAdmin || !isPinVerified) {
    const isAdminDomain = checkIsAdminDomain();
    return <Navigate to={isAdminDomain ? "/login" : "/admin/login"} replace />;
  }

  return <>{children}</>;
};
