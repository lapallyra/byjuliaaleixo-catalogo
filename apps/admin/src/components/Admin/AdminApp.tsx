import { Suspense } from 'react';
import { Routes, Route } from 'react-router-dom';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { ProtectedRoute } from '../ProtectedRoute';
import { ErrorBoundary } from '../ErrorBoundary';
import { AdminLoginView } from '../AdminLoginView';
import { LoadingScreen } from '../LoadingScreen';
import { lazyWithRetry } from '../../lib/lazyWithRetry';
import { AdminThemeProvider, useAdminTheme } from './ui/AdminThemeContext';

const AdminDashboard = lazyWithRetry(() =>
  import('../AdminDashboard').then(m => ({ default: m.AdminDashboard }))
);

function AdminErrorFallback() {
  const { theme } = useAdminTheme();
  return (
    <div
      data-admin-theme={theme}
      className="admin-login-wrapper min-h-screen w-full flex flex-col items-center justify-center p-4 text-center"
    >
      <div className="max-w-md w-full admin-glass-surface admin-glow-bottom-medium rounded-[12px] p-5 flex flex-col items-center">
        <div className="admin-icon-orb w-12 h-12 rounded-[10px] flex items-center justify-center mb-3 text-rose-500">
          <AlertTriangle size={20} />
        </div>
        <h1 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold admin-heading-color mb-1.5">
          Erro ao carregar o painel
        </h1>
        <p className="admin-text-muted mb-4 max-w-sm text-[13px] leading-relaxed">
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
  );
}

export function AdminApp() {
  return (
    <AdminThemeProvider>
      <Routes>
        <Route path="login" element={<AdminLoginView />} />
        <Route
          path="*"
          element={
            <ProtectedRoute>
              <ErrorBoundary fallback={<AdminErrorFallback />}>
                <Suspense fallback={<LoadingScreen />}>
                  <AdminDashboard
                    onGoBack={() => {
                      const target =
                        String(import.meta.env.VITE_SITE_URL || '').trim() ||
                        (window.location.hostname.startsWith('admin.')
                          ? 'https://www.byjuliaaleixo.online'
                          : '/');
                      window.location.assign(target);
                    }}
                  />
                </Suspense>
              </ErrorBoundary>
            </ProtectedRoute>
          }
        />
      </Routes>
    </AdminThemeProvider>
  );
}
