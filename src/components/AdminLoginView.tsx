import React, { useState, useRef, useEffect } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from './AuthProvider';
import { ArrowLeft, Loader2, ShieldCheck, KeyRound, Eye, EyeOff, CheckCircle2, LogIn } from 'lucide-react';
import { checkIsAdminDomain } from '../lib/utils';
import { login, loginWithRedirect } from '../lib/firebase';

const BOX_COUNT = 4;

export function AdminLoginView() {
  const { firebaseUser, isFirebaseAdmin, isPinVerified, verifyAdminPin, loading } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [pinDigits, setPinDigits] = useState<string[]>(Array(BOX_COUNT).fill(''));
  const [showPin, setShowPin] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [popupBlocked, setPopupBlocked] = useState(false);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    fetch('/api/health', { credentials: 'include', cache: 'no-store' }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!isPinVerified) {
      const timer = setTimeout(() => {
        inputRefs.current[0]?.focus();
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [isPinVerified]);

  const enteredCode = pinDigits.join('');
  const adminTargetRoute = checkIsAdminDomain() ? '/' : '/admin';

  const attemptVerifyPin = async (codeToVerify: string, clearOnFailure: boolean) => {
    if (isVerifying) return;
    setIsVerifying(true);
    try {
      const result = await verifyAdminPin(codeToVerify);
      if (result.ok) {
        if (firebaseUser && isFirebaseAdmin) {
          navigate(adminTargetRoute, { replace: true });
        }
        return;
      }
      if (clearOnFailure) {
        setError(result.error || 'Código único inválido. Digite o código secreto correto de liberação.');
        setPinDigits(Array(BOX_COUNT).fill(''));
        setTimeout(() => inputRefs.current[0]?.focus(), 50);
      } else if (result.isConnectionError && result.error) {
        setError(result.error);
      }
    } finally {
      setIsVerifying(false);
    }
  };

  const handleGoogleConnect = async () => {
    if (isGoogleLoading) return;
    setError(null);
    setPopupBlocked(false);
    setIsGoogleLoading(true);
    try {
      await login();
    } catch (err: any) {
      const code = String(err?.code || '');
      if (code === 'auth/popup-blocked') {
        setPopupBlocked(true);
        setError('O popup de login foi bloqueado pelo navegador. Clique em "Continuar por redirecionamento" abaixo.');
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('Login com Google cancelado. Conclua a seleção da conta autorizada para continuar.');
      } else if (code === 'auth/unauthorized-domain') {
        const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
        setError(`O domínio "${currentHost}" ainda não está autorizado no Firebase Authentication. Adicione-o em Domínios Autorizados ou recarregue a página.`);
      } else {
        setError('Não foi possível conectar com o Google agora. Tente novamente.');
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

  const handleDigitChange = (index: number, rawValue: string) => {
    setError(null);
    const sanitized = rawValue.replace(/\D/g, '');
    if (!sanitized) {
      const next = [...pinDigits];
      next[index] = '';
      setPinDigits(next);
      return;
    }

    if (sanitized.length > 1) {
      const next = [...pinDigits];
      const chars = sanitized.slice(0, BOX_COUNT - index).split('');
      chars.forEach((ch, offset) => {
        next[index + offset] = ch;
      });
      setPinDigits(next);
      const nextFocus = Math.min(BOX_COUNT - 1, index + chars.length);
      inputRefs.current[nextFocus]?.focus();

      const combined = next.join('');
      if (combined.length === BOX_COUNT) {
        void attemptVerifyPin(combined, true);
      }
      return;
    }

    const next = [...pinDigits];
    next[index] = sanitized;
    setPinDigits(next);

    if (index < BOX_COUNT - 1) {
      inputRefs.current[index + 1]?.focus();
    }

    const combined = next.join('');
    if (combined.length === BOX_COUNT) {
      void attemptVerifyPin(combined, true);
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (pinDigits[index]) {
        const next = [...pinDigits];
        next[index] = '';
        setPinDigits(next);
      } else if (index > 0) {
        const next = [...pinDigits];
        next[index - 1] = '';
        setPinDigits(next);
        inputRefs.current[index - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < BOX_COUNT - 1) {
      inputRefs.current[index + 1]?.focus();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void handleSubmitCode();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, BOX_COUNT);
    if (!pasted) return;
    setError(null);
    const next = Array(BOX_COUNT).fill('');
    pasted.split('').forEach((ch, idx) => {
      next[idx] = ch;
    });
    setPinDigits(next);
    const focusIdx = Math.min(BOX_COUNT - 1, pasted.length);
    inputRefs.current[focusIdx]?.focus();

    const combined = next.join('');
    if (combined.length === BOX_COUNT) {
      void attemptVerifyPin(combined, true);
    }
  };

  const handleSubmitCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);

    if (isPinVerified) {
      if (firebaseUser && isFirebaseAdmin) {
        navigate(adminTargetRoute, { replace: true });
      }
      return;
    }

    await attemptVerifyPin(enteredCode, true);
  };

  if (firebaseUser && isFirebaseAdmin && isPinVerified) {
    return <Navigate to={adminTargetRoute} replace />;
  }

  const needsGoogleAuth = isPinVerified && (!firebaseUser || !isFirebaseAdmin);
  const unauthorizedGoogleAccount = Boolean(firebaseUser && !isFirebaseAdmin && !loading);

  return (
    <div className="min-h-screen bg-[#FAF8F5] flex flex-col items-center justify-center p-3 sm:p-6 text-center relative font-sans overflow-x-clip">
      <div className="absolute top-4 left-4 sm:top-6 sm:left-6">
        <button
          onClick={() => navigate('/')}
          className="w-10 h-10 bg-white text-[#0F2C59] rounded-full flex items-center justify-center hover:border-[#D4AF37] hover:text-[#D4AF37] transition-all border border-[#D4AF37]/30 shadow-md cursor-pointer"
          title="Voltar para a Loja"
        >
          <ArrowLeft size={16} />
        </button>
      </div>

      <form
        onSubmit={handleSubmitCode}
        className="max-w-md w-full bg-white border border-[#D4AF37]/30 p-5 sm:p-9 rounded-3xl sm:rounded-[28px] shadow-xl flex flex-col items-center"
      >
        <div className="w-16 h-16 bg-[#F3ECDF] rounded-2xl flex items-center justify-center mb-5 border border-[#D4AF37]/40 text-[#D4AF37]">
          <ShieldCheck size={32} strokeWidth={1.5} />
        </div>
        <h2 className="whitespace-nowrap text-[clamp(1.1rem,4.5vw,1.5rem)] font-bold text-[#0F2C59] mb-1 uppercase tracking-tight">
          Painel Administrativo
        </h2>
        <p className="text-[#1B2537]/65 mb-6 font-sans text-xs uppercase tracking-widest leading-relaxed">
          Madrinha VIP • Acesso por Código Único
        </p>

        {error && (
          <p className="w-full text-[11px] font-medium text-rose-600 mb-5 p-3.5 bg-rose-50/80 rounded-xl border border-rose-200/60 leading-relaxed text-left">
            {error}
          </p>
        )}

        {unauthorizedGoogleAccount && (
          <p className="w-full text-[11px] font-medium text-amber-800 mb-5 p-3.5 bg-amber-50/90 rounded-xl border border-amber-200/70 leading-relaxed text-left">
            A conta Google conectada ({firebaseUser?.email}) não possui permissão de administrador. Conecte uma conta autorizada.
          </p>
        )}

        {!isPinVerified && (
          <div className="w-full mb-5">
            <div className="flex items-center justify-between mb-2.5">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-[#0F2C59]">
                <KeyRound size={12} className="text-[#D4AF37]" />
                Código Único de Acesso
              </span>
              <button
                type="button"
                onClick={() => setShowPin((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#1B2537]/60 hover:text-[#0F2C59] transition-colors cursor-pointer"
              >
                {showPin ? <EyeOff size={12} /> : <Eye size={12} />}
                <span>{showPin ? 'Ocultar' : 'Mostrar'}</span>
              </button>
            </div>

            <div className="grid grid-cols-4 gap-2.5 sm:gap-3 max-w-[260px] mx-auto">
              {pinDigits.map((digit, index) => (
                <input
                  key={index}
                  ref={(el) => {
                    inputRefs.current[index] = el;
                  }}
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={1}
                  value={digit}
                  onChange={(e) => handleDigitChange(index, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(index, e)}
                  onPaste={handlePaste}
                  aria-label={`Dígito ${index + 1} do código de acesso`}
                  className={`w-full h-11 sm:h-13 text-center text-base sm:text-lg font-bold rounded-xl border transition-all outline-none bg-[#FAF8F5] text-[#0F2C59] ${
                    digit
                      ? 'border-[#0F2C59] bg-white shadow-xs'
                      : 'border-[#D4AF37]/40 focus:border-[#0F2C59] focus:bg-white focus:ring-2 focus:ring-[#D4AF37]/25'
                  }`}
                />
              ))}
            </div>

            <p className="mt-2 text-[10px] text-[#1B2537]/55 font-medium tracking-wide">
              Digite o código secreto de liberação nos campos acima
            </p>
          </div>
        )}

        {isPinVerified && (
          <div className="w-full mb-5 p-4 rounded-2xl bg-[#F3ECDF]/60 border border-[#D4AF37]/40 text-left">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-[#0F2C59] mb-1.5">
              <CheckCircle2 size={14} className="text-[#D4AF37]" />
              <span>Código secreto validado</span>
            </div>
            {needsGoogleAuth && (
              <p className="text-xs text-[#1B2537]/75 leading-relaxed">
                Conecte sua conta Google autorizada para liberar o acesso ao banco de dados, pedidos e envio de imagens.
              </p>
            )}
          </div>
        )}

        {!isPinVerified ? (
          <button
            type="submit"
            disabled={isVerifying}
            className="w-full bg-[#0F2C59] hover:bg-[#1B3F7A] disabled:opacity-70 text-white font-bold py-3.5 px-6 rounded-xl transition-all text-xs uppercase tracking-widest flex items-center justify-center gap-2 shadow-sm cursor-pointer border border-[#D4AF37]/40"
          >
            {isVerifying ? (
              <>
                <Loader2 size={16} className="text-[#D4AF37] animate-spin" />
                <span>Validando...</span>
              </>
            ) : (
              <>
                <ShieldCheck size={16} className="text-[#D4AF37]" />
                <span>Entrar no Painel</span>
              </>
            )}
          </button>
        ) : (
          <div className="w-full flex flex-col gap-2.5">
            <button
              type="button"
              onClick={handleGoogleConnect}
              disabled={isGoogleLoading}
              className="w-full bg-[#0F2C59] hover:bg-[#1B3F7A] disabled:opacity-70 text-white font-bold py-3.5 px-6 rounded-xl transition-all text-xs uppercase tracking-widest flex items-center justify-center gap-2 shadow-sm cursor-pointer border border-[#D4AF37]/40"
            >
              {isGoogleLoading ? (
                <>
                  <Loader2 size={16} className="text-[#D4AF37] animate-spin" />
                  <span>Conectando...</span>
                </>
              ) : (
                <>
                  <LogIn size={16} className="text-[#D4AF37]" />
                  <span>{unauthorizedGoogleAccount ? 'Trocar Conta Google' : 'Conectar com Google'}</span>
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
        )}

        <button
          type="button"
          onClick={() => navigate('/')}
          className="text-[#1B2537]/60 hover:text-[#0F2C59] transition-all text-[10px] uppercase font-bold tracking-wider mt-6 flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft size={13} /> Ir para a Loja
        </button>
      </form>
    </div>
  );
}
