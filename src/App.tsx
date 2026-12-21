import React, { Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './components/AuthProvider';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AdminOrchestratorProvider } from './components/AdminOrchestratorSystem';
import { SiteApp } from './components/Site/SiteApp';

import { checkIsAdminDomain } from './lib/utils';
import { LoadingScreen } from './components/LoadingScreen';
import { AppDialogProvider } from './components/AppDialogProvider';
import { AdminApp } from './components/Admin/AdminApp';
import { CustomerCompletionPage } from './components/Site/CustomerCompletionPage';
import { PublicOrderTrackingPage } from './components/PublicOrderTrackingPage';
import { OrderReviewPage } from './components/Site/OrderReviewPage';
import { OwnershipVerificationLinkPage } from './components/Site/OwnershipVerificationLinkPage';

function MainApp() {
  const isAdminDomain = checkIsAdminDomain();

  return (
    <Suspense fallback={<LoadingScreen />}>
      <Routes>
        <Route path="/completar-cadastro/:token" element={<CustomerCompletionPage />} />
        <Route path="/acompanhar/:code" element={<PublicOrderTrackingPage />} />
        <Route path="/conferir-pedido/:code" element={<OrderReviewPage />} />
        <Route path="/approval/:code" element={<OrderReviewPage />} />
        <Route path="/confirmar-titularidade/:token" element={<OwnershipVerificationLinkPage />} />
        {isAdminDomain ? (
          <>
            <Route path="/admin/login" element={<Navigate to="/login" replace />} />
            <Route path="/admin/*" element={<Navigate to="/" replace />} />
            <Route path="/*" element={<AdminApp />} />
          </>
        ) : (
          <>
            <Route path="/admin/*" element={<AdminApp />} />
            <Route path="/*" element={<SiteApp />} />
          </>
        )}
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ErrorBoundary>
        <AppDialogProvider>
          <BrowserRouter>
            <AdminOrchestratorProvider>
              <MainApp />
            </AdminOrchestratorProvider>
          </BrowserRouter>
        </AppDialogProvider>
      </ErrorBoundary>
    </AuthProvider>
  );
}
