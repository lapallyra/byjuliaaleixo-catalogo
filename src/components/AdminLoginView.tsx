import React, { useState, useEffect } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from './AuthProvider';
import { ArrowLeft, Loader2, ShieldCheck, LogIn, LogOut } from 'lucide-react';
import { checkIsAdminDomain } from '../lib/utils';
import { login, loginWithRedirect, checkRedirectLoginResult, logout as firebaseLogout } from '../lib/firebase';

export function AdminLoginView() {
  const { firebaseUser, isFirebaseAdmin, loading } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [popupBlocked, setPopupBlocked] = useState(false);

  const adminTargetRoute = checkIsAdminDomain() ? '/' : '/admin';

  useEffect(() => {
    let active = true;
    checkRedirectLoginResult().catch((err: any) => {
      if (!active) return;
      const code = String(err?.code || '');
      if (code === 'auth/unauthorized-domain') {
        const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
        setError(`O domínio "${currentHost}" precisa estar listado em Domínios Autorizados no Firebase Authentication.`);
      } else if (code && code !== 'auth/popup-closed-by-user') {
        setError(`Não foi possível concluir o login com Google (${code}). Tente novamente.`);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleGoogleConnect = async () => {
    if (isGoogleLoading) return;
    setError(null);
    setPopupBlocked(false);
    setIsGoogleLoading(true);
    try {
      await login();
    } catch (err: any) {
      const code = String(err?.code || '');
      setPopupBlocked(true);
      if (code === 'auth/popup-blocked') {
        setError('O popup de login foi bloqueado pelo navegador. Clique em "Continuar por redirecionamento" abaixo.');
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('Login com Google cancelado ou fechado. Tente novamente ou use "Continuar por redirecionamento" abaixo.');
      } else if (code === 'auth/unauthorized-domain') {
        const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
        setError(`O domínio "${currentHost}" precisa estar autorizado no Firebase Authentication (Authentication > Settings > Authorized domains).`);
      } else {
        setError(`Falha ao abrir login com Google (${code || 'erro desconhecido'}). Use "Continuar por redirecionamento" abaixo.`);
      }
    } finally {
      setIsGoogleLoading(false);
    }
  };

  const handleGoogleRedirect = async () => {
    setError(null);
    setIsGoogleLoading(true);
    try {
      await loginWithRedirect();
    } catch {
      setIsGoogleLoading(false);
      setError('Não foi possível iniciar o redirecionamento com o Google.');
    }
  };

  const handleSwitchAccount = async () => {
    setError(null);
    setIsGoogleLoading(true);
    try {
      await firebaseLogout();
      await login();
    } catch (err: any) {
      const code = String(err?.code || '');
      setPopupBlocked(true);
      if (code === 'auth/popup-blocked') {
        setError('O popup de login foi bloqueado pelo navegador. Clique em "Continuar por redirecionamento" abaixo.');
      } else if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        setError('Não foi possível trocar a conta Google agora. Tente novamente.');
      }
    } finally {
      setIsGoogleLoading(false);
    }
  };

  if (!loading && firebaseUser && isFirebaseAdmin) {
    return <Navigate to={adminTargetRoute} replace />;
  }

  const unauthorizedGoogleAccount = Boolean(firebaseUser && !isFirebaseAdmin && !loading);

  return (
    <div className="admin-login-wrapper min-h-screen w-full bg-[#FFFFFF] flex flex-col items-center justify-center px-3 py-6 text-center relative overflow-x-clip">
      <div className="absolute top-4 left-3 sm:top-6 sm:left-6">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="admin-btn-secondary w-[40px] h-[40px] p-0 rounded-[12px] flex items-center justify-center text-[#1E293B] cursor-pointer"
          title="Voltar para a loja"
          aria-label="Voltar para a loja"
        >
          <ArrowLeft size={16} strokeWidth={1.75} />
        </button>
      </div>

      <div className="max-w-md w-full admin-glass-surface admin-glass-elevated admin-glass-reflect-lilac p-6 sm:p-9 rounded-[16px] flex flex-col items-center">
        <div className="admin-icon-orb w-16 h-16 rounded-[16px] flex items-center justify-center mb-5 text-[#DB2777]">
          <ShieldCheck size={30} strokeWidth={1.75} />
        </div>
        <h2 className="whitespace-nowrap text-[clamp(1.2rem,4vw,1.5rem)] font-semibold text-[#1E293B] mb-1.5 tracking-[-0.02em]">
          Painel administrativo
        </h2>
        <p className="text-[#64748B] mb-6 text-[14px] leading-relaxed">
          Acesso restrito com conta Google autorizada
        </p>

        {error && (
          <p className="w-full text-[13px] font-medium text-rose-700 mb-5 p-3.5 bg-rose-50/90 rounded-[12px] border border-rose-200/75 leading-relaxed text-left">
            {error}
          </p>
        )}

        {unauthorizedGoogleAccount && (
          <div className="w-full mb-5 p-3.5 bg-amber-50/90 rounded-[12px] border border-amber-200/75 text-left">
            <p className="text-[13px] font-medium text-amber-900 leading-relaxed mb-2">
              A conta Google conectada (<strong>{firebaseUser?.email}</strong>) não possui permissão de administrador.
            </p>
            <button
              type="button"
              onClick={handleSwitchAccount}
              disabled={isGoogleLoading}
              className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#1E293B] hover:text-[#DB2777] transition-colors cursor-pointer"
            >
              <LogOut size={14} strokeWidth={1.75} />
              <span>Entrar com outro e-mail Google</span>
            </button>
          </div>
        )}

        <div className="w-full flex flex-col gap-3">
          <button
            type="button"
            onClick={unauthorizedGoogleAccount ? handleSwitchAccount : handleGoogleConnect}
            disabled={isGoogleLoading || loading}
            className="admin-btn-primary w-full h-[44px] px-6 rounded-[12px] text-[14px] font-medium flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-65"
          >
            {isGoogleLoading || loading ? (
              <>
                <Loader2 size={18} strokeWidth={1.75} className="animate-spin" />
                <span>Autenticando com Google...</span>
              </>
            ) : (
              <>
                <LogIn size={18} strokeWidth={1.75} />
                <span>{unauthorizedGoogleAccount ? 'Trocar conta Google' : 'Entrar com a conta Google'}</span>
              </>
            )}
          </button>

          {popupBlocked && (
            <button
              type="button"
              onClick={handleGoogleRedirect}
              disabled={isGoogleLoading}
              className="admin-btn-secondary w-full h-[42px] px-5 rounded-[12px] text-[14px] font-medium cursor-pointer"
            >
              Continuar por redirecionamento
            </button>
          )}
        </div>

        <p className="mt-4 text-[12px] text-[#64748B]">
          Apenas contas administrativas autorizadas têm acesso ao sistema
        </p>

        <button
          type="button"
          onClick={() => navigate('/')}
          className="text-[#64748B] hover:text-[#1E293B] transition-colors text-[13px] font-medium mt-6 flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft size={14} strokeWidth={1.75} />
          <span>Ir para a loja</span>
        </button>
      </div>
    </div>
  );
}
