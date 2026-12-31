import React from "react";
import { useLocation, Navigate } from "react-router-dom";
import { useAuth } from "./AuthProvider";
import { LoadingScreen } from "./LoadingScreen";

export const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, isStaff, isFirebaseAdmin, role, loading } = useAuth();
  const location = useLocation();

  React.useEffect(() => {
    console.log("[Guard] ProtectedRoute State:", {
      path: location.pathname,
      loading,
      authenticated: !!firebaseUser,
      isStaff,
      role,
      userEmail: firebaseUser?.email,
    });
  }, [location.pathname, loading, firebaseUser, isStaff, role]);

  if (loading) {
    return <LoadingScreen />;
  }

  if (!firebaseUser || (!isStaff && !isFirebaseAdmin)) {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
};
