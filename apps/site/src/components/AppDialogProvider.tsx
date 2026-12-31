import React, { useEffect, useState, useRef } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { showToast, ToastInput, ToastVariant, ToastViewport } from './ui/ToastNotification';

export type { ToastInput, ToastVariant };

export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  confirmText?: string;
  cancelLabel?: string;
  destructive?: boolean;
  danger?: boolean;
}

export interface AlertOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  confirmText?: string;
  variant?: 'info' | 'success' | 'error' | 'warning';
}

export interface PromptOptions {
  title?: string;
  message: string;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  confirmText?: string;
  cancelLabel?: string;
}

type DialogQueueItem =
  | {
      kind: 'confirm';
      options: ConfirmOptions;
      resolve: (value: boolean) => void;
    }
  | {
      kind: 'alert';
      options: AlertOptions;
      resolve: () => void;
    }
  | {
      kind: 'prompt';
      options: PromptOptions;
      resolve: (value: string | null) => void;
    };

type DialogDispatcher = (item: DialogQueueItem) => void;

let enqueueDialog: DialogDispatcher | null = null;

export function appConfirm(input: string | ConfirmOptions): Promise<boolean> {
  const options: ConfirmOptions =
    typeof input === 'string' ? { message: input } : input;

  return new Promise<boolean>((resolve) => {
    if (!enqueueDialog) {
      console.warn('[AppDialog] Provider não montado para confirmação:', options.message);
      resolve(false);
      return;
    }
    enqueueDialog({ kind: 'confirm', options, resolve });
  });
}

export function appAlert(input: string | AlertOptions): Promise<void> {
  const options: AlertOptions =
    typeof input === 'string' ? { message: input } : input;

  return new Promise<void>((resolve) => {
    if (!enqueueDialog) {
      console.warn('[AppDialog] Alert:', options.message);
      resolve();
      return;
    }
    enqueueDialog({ kind: 'alert', options, resolve });
  });
}

export function appPrompt(
  input: string | PromptOptions,
  defaultValue?: string
): Promise<string | null> {
  const options: PromptOptions =
    typeof input === 'string'
      ? { message: input, defaultValue }
      : input;

  return new Promise<string | null>((resolve) => {
    if (!enqueueDialog) {
      console.warn('[AppDialog] Provider não montado para prompt:', options.message);
      resolve(null);
      return;
    }
    enqueueDialog({ kind: 'prompt', options, resolve });
  });
}

export function appToast(
  message: string | ToastInput,
  variant: ToastVariant = 'success'
): void {
  showToast(message, variant);
}

export const AppDialogProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [queue, setQueue] = useState<DialogQueueItem[]>([]);
  const [promptValue, setPromptValue] = useState('');
  const promptInputRef = useRef<HTMLInputElement | null>(null);

  const activeDialog = queue[0] || null;

  useEffect(() => {
    enqueueDialog = (item: DialogQueueItem) => {
      setQueue((prev) => [...prev, item]);
    };
    return () => {
      enqueueDialog = null;
    };
  }, []);

  useEffect(() => {
    if (activeDialog?.kind === 'prompt') {
      setPromptValue(activeDialog.options.defaultValue || '');
      const t = window.setTimeout(() => promptInputRef.current?.focus(), 40);
      return () => window.clearTimeout(t);
    }
  }, [activeDialog]);

  const closeCurrent = () => {
    setQueue((prev) => prev.slice(1));
  };

  const handleConfirm = (accepted: boolean) => {
    if (!activeDialog) return;
    if (activeDialog.kind === 'confirm') {
      activeDialog.resolve(accepted);
    } else if (activeDialog.kind === 'alert') {
      activeDialog.resolve();
    } else if (activeDialog.kind === 'prompt') {
      activeDialog.resolve(accepted ? promptValue : null);
    }
    closeCurrent();
  };

  useEffect(() => {
    if (!activeDialog) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleConfirm(false);
      } else if (e.key === 'Enter' && activeDialog.kind !== 'prompt') {
        e.preventDefault();
        handleConfirm(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeDialog, promptValue]);

  const isDestructive =
    activeDialog?.kind === 'confirm' &&
    (activeDialog.options.destructive ??
      activeDialog.options.danger ??
      /excluir|deletar|remover|resetar|apagar|sobrescrever/i.test(
        activeDialog.options.message
      ));

  return (
    <>
      {children}

      {/* Global Liquid Glass 3D Luminous Toast Viewport */}
      <ToastViewport />

      {/* Blocking In-App Confirm / Alert / Prompt Modal */}
      {activeDialog && (
        <div
          className="fixed inset-0 z-[9999] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => handleConfirm(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bg-[#FAF8F5] border border-[#D4AF37]/35 rounded-3xl shadow-2xl max-w-md w-full p-6 sm:p-7 text-[#1B2537] animate-in zoom-in-95 fade-in duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3.5 mb-4">
              <div
                className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border ${
                  isDestructive || (activeDialog.kind === 'alert' && activeDialog.options.variant === 'error')
                    ? 'bg-rose-50 text-rose-600 border-rose-200'
                    : activeDialog.kind === 'alert' && activeDialog.options.variant === 'success'
                      ? 'bg-emerald-50 text-emerald-600 border-emerald-200'
                      : 'bg-[#F3ECDF] text-[#0F2C59] border-[#D4AF37]/40'
                }`}
              >
                {isDestructive || (activeDialog.kind === 'alert' && activeDialog.options.variant === 'error') ? (
                  <AlertTriangle size={20} />
                ) : activeDialog.kind === 'alert' && activeDialog.options.variant === 'success' ? (
                  <CheckCircle2 size={20} />
                ) : (
                  <Info size={20} />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-base font-bold text-[#0F2C59] leading-tight">
                  {activeDialog.options.title ||
                    (activeDialog.kind === 'confirm'
                      ? isDestructive
                        ? 'Confirmar Exclusão'
                        : 'Confirmar Ação'
                      : activeDialog.kind === 'prompt'
                        ? 'Informação Necessária'
                        : 'Aviso do Sistema')}
                </h3>
                <p className="text-xs sm:text-sm text-[#1B2537]/80 mt-1.5 leading-relaxed whitespace-pre-line">
                  {activeDialog.options.message}
                </p>
              </div>
            </div>

            {activeDialog.kind === 'prompt' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleConfirm(true);
                }}
                className="mb-5"
              >
                <input
                  ref={promptInputRef}
                  type="text"
                  value={promptValue}
                  onChange={(e) => setPromptValue(e.target.value)}
                  placeholder={activeDialog.options.placeholder || 'Digite aqui...'}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#D4AF37]/40 text-sm text-[#0F2C59] outline-none focus:border-[#0F2C59] focus:ring-2 focus:ring-[#D4AF37]/25"
                />
              </form>
            )}

            <div className="flex items-center justify-end gap-2.5 mt-5">
              {activeDialog.kind !== 'alert' && (
                <button
                  type="button"
                  onClick={() => handleConfirm(false)}
                  className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-xs font-bold uppercase tracking-wider text-[#1B2537]/75 hover:bg-slate-50 transition-all cursor-pointer"
                >
                  {activeDialog.options.cancelLabel || 'Cancelar'}
                </button>
              )}
              <button
                type="button"
                onClick={() => handleConfirm(true)}
                className={`px-5 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider text-white transition-all cursor-pointer shadow-sm ${
                  isDestructive
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-[#0F2C59] hover:bg-[#1B3F7A] border border-[#D4AF37]/40'
                }`}
              >
                {activeDialog.kind === 'alert'
                  ? activeDialog.options.confirmLabel || activeDialog.options.confirmText || 'OK'
                  : activeDialog.options.confirmLabel ||
                    activeDialog.options.confirmText ||
                    (isDestructive ? 'Sim, Confirmar' : 'Confirmar')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
