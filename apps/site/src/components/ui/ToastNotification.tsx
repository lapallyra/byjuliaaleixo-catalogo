import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

export type ToastVariant = 'success' | 'info' | 'warning' | 'error';

export interface ToastInput {
  title?: string;
  message: string;
  variant?: ToastVariant;
  durationMs?: number;
  dedupeKey?: string;
}

interface ToastRecord {
  id: string;
  dedupeKey: string;
  title?: string;
  message: string;
  variant: ToastVariant;
  durationMs: number;
}

type Listener = (toasts: ToastRecord[]) => void;

const DEFAULT_DURATION_MS: Record<ToastVariant, number> = {
  success: 2000,
  info: 3000,
  warning: 4500,
  error: 4500,
};

const MAX_VISIBLE_TOASTS = 3;
const DEDUPE_WINDOW_MS = 2500;

let activeToasts: ToastRecord[] = [];
const listeners = new Set<Listener>();
const timers = new Map<string, number>();
const recentKeys = new Map<string, number>();
let seq = 0;

function emit() {
  const snapshot = [...activeToasts];
  queueMicrotask(() => {
    listeners.forEach((listener) => listener(snapshot));
  });
}

function pruneRecentKeys(now: number) {
  for (const [key, timestamp] of recentKeys.entries()) {
    if (now - timestamp > DEDUPE_WINDOW_MS) {
      recentKeys.delete(key);
    }
  }
}

export function dismissToast(id: string): void {
  const timerId = timers.get(id);
  if (timerId !== undefined) {
    window.clearTimeout(timerId);
    timers.delete(id);
  }
  const next = activeToasts.filter((t) => t.id !== id);
  if (next.length !== activeToasts.length) {
    activeToasts = next;
    emit();
  }
}

export function clearAllToasts(): void {
  timers.forEach((timerId) => window.clearTimeout(timerId));
  timers.clear();
  recentKeys.clear();
  if (activeToasts.length > 0) {
    activeToasts = [];
    emit();
  }
}

export function showToast(
  input: string | ToastInput,
  variantArg: ToastVariant = 'success'
): string | null {
  const normalized: ToastInput =
    typeof input === 'string'
      ? { message: input, variant: variantArg }
      : input;

  const message = String(normalized.message || '').trim();
  if (!message) return null;

  const title = normalized.title?.trim() || undefined;
  const variant: ToastVariant = normalized.variant || variantArg || 'success';
  const durationMs =
    typeof normalized.durationMs === 'number' && normalized.durationMs > 0
      ? normalized.durationMs
      : DEFAULT_DURATION_MS[variant];

  const dedupeKey = (
    normalized.dedupeKey ||
    `${variant}::${(title || '').toLowerCase()}::${message.toLowerCase()}`
  ).trim();

  const now = Date.now();
  pruneRecentKeys(now);

  // Prevent duplicates while active or within the recent dedupe window
  const hasActiveDuplicate = activeToasts.some((t) => t.dedupeKey === dedupeKey);
  const lastShownAt = recentKeys.get(dedupeKey);
  if (hasActiveDuplicate || (lastShownAt !== undefined && now - lastShownAt < DEDUPE_WINDOW_MS)) {
    return null;
  }

  recentKeys.set(dedupeKey, now);
  const id = `madrinha-toast-${now}-${++seq}`;

  const nextToast: ToastRecord = {
    id,
    dedupeKey,
    title,
    message,
    variant,
    durationMs,
  };

  // Cap stack so notifications never crowd the interface
  const combined = [...activeToasts, nextToast];
  if (combined.length > MAX_VISIBLE_TOASTS) {
    const dropped = combined.splice(0, combined.length - MAX_VISIBLE_TOASTS);
    dropped.forEach((d) => {
      const oldTimer = timers.get(d.id);
      if (oldTimer !== undefined) {
        window.clearTimeout(oldTimer);
        timers.delete(d.id);
      }
    });
  }

  activeToasts = combined;
  emit();

  if (typeof window !== 'undefined') {
    const timerId = window.setTimeout(() => {
      dismissToast(id);
    }, durationMs);
    timers.set(id, timerId);
  }

  return id;
}

function ToastIcon({ variant }: { variant: ToastVariant }) {
  if (variant === 'error') {
    return <XCircle size={17} strokeWidth={2.2} aria-hidden="true" />;
  }
  if (variant === 'warning') {
    return <AlertTriangle size={17} strokeWidth={2.2} aria-hidden="true" />;
  }
  if (variant === 'info') {
    return <Info size={17} strokeWidth={2.2} aria-hidden="true" />;
  }
  return <CheckCircle2 size={17} strokeWidth={2.2} aria-hidden="true" />;
}

export const ToastViewport: React.FC = () => {
  const [toasts, setToasts] = useState<ToastRecord[]>(() => [...activeToasts]);
  const [mounted, setMounted] = useState(false);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    setMounted(true);
    const listener: Listener = (next) => setToasts(next);
    listeners.add(listener);
    // Sync immediately in case a toast arrived before listener attached
    setToasts([...activeToasts]);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  if (!mounted || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      className="madrinha-toast-viewport"
      aria-live="polite"
      aria-relevant="additions text"
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            layout={!prefersReducedMotion}
            initial={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 18, scale: 0.94 }
            }
            animate={
              prefersReducedMotion
                ? { opacity: 1 }
                : { opacity: 1, y: 0, scale: 1 }
            }
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 12, scale: 0.95 }
            }
            transition={{
              duration: prefersReducedMotion ? 0.14 : 0.24,
              ease: [0.16, 1, 0.3, 1],
            }}
            role={toast.variant === 'error' || toast.variant === 'warning' ? 'alert' : 'status'}
            className={`madrinha-toast madrinha-toast--${toast.variant}`}
          >
            <div className="madrinha-toast__icon">
              <ToastIcon variant={toast.variant} />
            </div>

            <div
              className={`madrinha-toast__content${
                toast.title ? ' madrinha-toast__content--with-title' : ''
              }`}
            >
              {toast.title && (
                <p className="madrinha-toast__title">{toast.title}</p>
              )}
              <p className="madrinha-toast__message">{toast.message}</p>
            </div>

            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="madrinha-toast__close"
              aria-label="Fechar notificação"
            >
              <X size={15} strokeWidth={2.2} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>,
    document.body
  );
};
