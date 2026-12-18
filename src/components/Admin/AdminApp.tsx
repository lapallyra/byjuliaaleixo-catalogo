import { Suspense } from 'react';
import { Routes, Route } from 'react-router-dom';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { ProtectedRoute } from '../ProtectedRoute';
import { ErrorBoundary } from '../ErrorBoundary';
import { AdminLoginView } from '../AdminLoginView';
import { LoadingScreen } from '../LoadingScreen';
import { lazyWithRetry } from '../../lib/lazyWithRetry';

const AdminDashboard = lazyWithRetry(() =>
  import('../AdminDashboard').then(m => ({ default: m.AdminDashboard }))
);

export function AdminApp() {
  return (
    <Routes>
      <Route path="login" element={<AdminLoginView />} />
      <Route path="*" element={
        <ProtectedRoute>
          <ErrorBoundary fallback={
            <div className="admin-login-wrapper min-h-screen w-full bg-[#FFFFFF] flex flex-col items-center justify-center p-6 text-center">
              <div className="max-w-md w-full admin-glass-surface admin-glass-elevated admin-glass-reflect-pink rounded-[16px] p-8 flex flex-col items-center">
                <div className="admin-icon-orb w-16 h-16 rounded-[16px] flex items-center justify-center mb-5 text-rose-500">
                  <AlertTriangle size={28} strokeWidth={1.75} />
                </div>
                <h1 className="whitespace-nowrap text-[clamp(1.25rem,3.5vw,1.5rem)] font-semibold text-[#1E293B] mb-2 tracking-[-0.02em]">
                  Erro ao carregar o painel
                </h1>
                <p className="text-[#64748B] mb-6 max-w-sm text-[14px] leading-relaxed">
                  Ocorreu uma falha inesperada ao carregar o painel administrativo. Recarregue a página para tentar novamente.
                </p>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="admin-btn-primary h-[42px] px-6 rounded-[12px] text-[14px] font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RefreshCw size={16} strokeWidth={1.75} />
                  <span>Recarregar página</span>
                </button>
              </div>
            </div>
          }>
            <Suspense fallback={<LoadingScreen />}>
              <AdminDashboard onGoBack={() => window.history.back()} />
            </Suspense>
          </ErrorBoundary>
        </ProtectedRoute>
      } />
    </Routes>
  );
}
