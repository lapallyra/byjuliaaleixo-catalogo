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
            <div className="admin-login-wrapper min-h-screen w-full bg-[#FAF8F5] flex flex-col items-center justify-center p-4 text-center">
              <div className="max-w-md w-full admin-glass-surface admin-glass-elevated rounded-[12px] p-5 flex flex-col items-center">
                <div className="admin-icon-orb w-12 h-12 rounded-[10px] flex items-center justify-center mb-3 text-rose-600">
                  <AlertTriangle size={20} />
                </div>
                <h1 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] mb-1.5">
                  Erro ao carregar o painel
                </h1>
                <p className="text-[#64748B] mb-4 max-w-sm text-[13px] leading-relaxed">
                  Ocorreu uma falha inesperada ao carregar o painel administrativo. Recarregue a página para tentar novamente.
                </p>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="admin-btn-primary"
                >
                  <RefreshCw size={16} />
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
