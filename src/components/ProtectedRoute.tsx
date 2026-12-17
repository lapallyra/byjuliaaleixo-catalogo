import React from 'react';
import { useLocation, Navigate } from 'react-router-dom';
import { useAuth } from './AuthProvider';
import { checkIsAdminDomain } from '../lib/utils';
import { LoadingScreen } from './LoadingScreen';

export const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, isFirebaseAdmin, loading } = useAuth();
  const location = useLocation();

  React.useEffect(() => {
    console.log('[Guard] ProtectedRoute State:', {
      path: location.pathname,
      loading,
      authenticated: !!firebaseUser,
      isFirebaseAdmin,
      userEmail: firebaseUser?.email,
    });
  }, [location.pathname, loading, firebaseUser, isFirebaseAdmin]);

  if (loading) {
    return <LoadingScreen />;
  }

  if (!firebaseUser || !isFirebaseAdmin) {
    const isAdminDomain = checkIsAdminDomain();
    return <Navigate to={isAdminDomain ? '/login' : '/admin/login'} replace />;
  }

  return <>{children}</>;
};
