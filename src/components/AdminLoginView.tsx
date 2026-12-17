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
    <div className="min-h-screen w-full bg-[#FAF8F5] flex flex-col items-center justify-center px-3 py-6 text-center relative font-sans overflow-x-clip">
      <div className="absolute top-4 left-3 sm:top-6 sm:left-6">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="w-10 h-10 bg-white text-[#0F2C59] rounded-full flex items-center justify-center hover:border-[#D4AF37] hover:text-[#D4AF37] transition-all border border-[#D4AF37]/30 shadow-md cursor-pointer"
          title="Voltar para a Loja"
        >
          <ArrowLeft size={16} />
        </button>
      </div>

      <div className="max-w-md w-full bg-white border border-[#D4AF37]/30 p-5 sm:p-9 rounded-3xl sm:rounded-[28px] shadow-xl flex flex-col items-center">
        <div className="w-16 h-16 bg-[#F3ECDF] rounded-2xl flex items-center justify-center mb-5 border border-[#D4AF37]/40 text-[#D4AF37]">
          <ShieldCheck size={32} strokeWidth={1.5} />
        </div>
        <h2 className="whitespace-nowrap text-[clamp(1.1rem,4.5vw,1.5rem)] font-bold text-[#0F2C59] mb-1 uppercase tracking-tight">
          Painel Administrativo
        </h2>
        <p className="text-[#1B2537]/65 mb-6 font-sans text-xs uppercase tracking-widest leading-relaxed">
          Madrinha VIP • Acesso com Conta Google
        </p>

        {error && (
          <p className="w-full text-[11px] font-medium text-rose-600 mb-5 p-3.5 bg-rose-50/80 rounded-xl border border-rose-200/60 leading-relaxed text-left">
            {error}
          </p>
        )}

        {unauthorizedGoogleAccount && (
          <div className="w-full mb-5 p-3.5 bg-amber-50/90 rounded-xl border border-amber-200/70 text-left">
            <p className="text-[11px] font-medium text-amber-900 leading-relaxed mb-2">
              A conta Google conectada (<strong>{firebaseUser?.email}</strong>) não possui permissão de administrador.
            </p>
            <button
              type="button"
              onClick={handleSwitchAccount}
              disabled={isGoogleLoading}
              className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#0F2C59] hover:text-[#A88334] transition-colors cursor-pointer"
            >
              <LogOut size={13} />
              <span>Entrar com outro e-mail Google</span>
            </button>
          </div>
        )}

        <div className="w-full flex flex-col gap-3">
          <button
            type="button"
            onClick={unauthorizedGoogleAccount ? handleSwitchAccount : handleGoogleConnect}
            disabled={isGoogleLoading || loading}
            className="w-full bg-[#0F2C59] hover:bg-[#1B3F7A] disabled:opacity-70 text-white font-bold py-4 px-6 rounded-2xl transition-all text-xs uppercase tracking-widest flex items-center justify-center gap-2.5 shadow-md cursor-pointer border border-[#D4AF37]/50 active:scale-95"
          >
            {isGoogleLoading || loading ? (
              <>
                <Loader2 size={18} className="text-[#D4AF37] animate-spin" />
                <span>Autenticando com Google...</span>
              </>
            ) : (
              <>
                <LogIn size={18} className="text-[#D4AF37]" />
                <span>{unauthorizedGoogleAccount ? 'Trocar Conta Google' : 'Entrar com a Conta Google'}</span>
              </>
            )}
          </button>

          {popupBlocked && (
            <button
              type="button"
              onClick={handleGoogleRedirect}
              disabled={isGoogleLoading}
              className="w-full bg-[#FAF8F5] hover:bg-[#F3ECDF] text-[#0F2C59] font-bold py-3 px-5 rounded-xl transition-all text-[11px] uppercase tracking-wider border border-[#D4AF37]/40 cursor-pointer"
            >
              Continuar por redirecionamento
            </button>
          )}
        </div>

        <p className="mt-4 text-[10px] text-[#1B2537]/55 font-medium tracking-wide">
          Acesso restrito aos e-mails administrativos autorizados
        </p>

        <button
          type="button"
          onClick={() => navigate('/')}
          className="text-[#1B2537]/60 hover:text-[#0F2C59] transition-all text-[10px] uppercase font-bold tracking-wider mt-6 flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft size={13} /> Ir para a Loja
        </button>
      </div>
    </div>
  );
}
