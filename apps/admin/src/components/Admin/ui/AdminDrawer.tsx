import React, { useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import {
  buildAdminNeonStyle,
  type AdminNeonIntensity,
} from './adminDesignTokens';

export interface AdminDrawerNavigation {
  currentIndex: number;
  total: number;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  label?: string;
}

export interface AdminDrawerProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  badges?: React.ReactNode;
  headerActions?: React.ReactNode;
  /** Coluna esquerda (desktop): resumo, métricas rápidas e ações rápidas. */
  summaryColumn?: React.ReactNode;
  /** Largura da coluna esquerda em telas grandes (`lg+`). */
  summaryWidthClassName?: string;
  /** Rodapé fixo opcional do drawer. */
  footer?: React.ReactNode;
  /** Navegação Anterior / Próximo entre itens da listagem atual sem fechar o drawer. */
  navigation?: AdminDrawerNavigation;
  /** Largura máxima no desktop (smartphone sempre usa tela inteira). */
  maxWidthClassName?: string;
  /** Cor e intensidade dinâmicas preparadas para status. */
  statusColor?: string;
  neonIntensity?: AdminNeonIntensity;
  zIndexClassName?: string;
  ariaLabel?: string;
  children: React.ReactNode;
}

/**
 * Drawer administrativo padronizado:
 * - Abertura lateral direita com fundo escurecido e desfoque;
 * - Cabeçalho fixo com título, status, navegação Anterior/Próximo e fechar;
 * - Duas colunas no desktop/tablet (`summaryColumn` à esquerda + `children` à direita);
 * - Tela inteira (`100dvh` / `w-full`) no smartphone, preservando ações e legibilidade;
 * - Compatível com temas CLEAN e DARK + brilho neon dinâmico por status.
 */
export const AdminDrawer: React.FC<AdminDrawerProps> = ({
  open,
  onClose,
  title,
  subtitle,
  icon,
  badges,
  headerActions,
  summaryColumn,
  summaryWidthClassName = 'lg:w-[300px] xl:w-[320px]',
  footer,
  navigation,
  maxWidthClassName = 'lg:max-w-[1040px]',
  statusColor,
  neonIntensity = 'medium',
  zIndexClassName = 'z-[160]',
  ariaLabel,
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      if (!isEditing && navigation) {
        if (event.key === 'ArrowLeft' && navigation.hasPrev) {
          event.preventDefault();
          navigation.onPrev();
        } else if (event.key === 'ArrowRight' && navigation.hasNext) {
          event.preventDefault();
          navigation.onNext();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose, navigation]);

  const neonStyle = buildAdminNeonStyle(statusColor, neonIntensity);
  const hasTwoColumns = Boolean(summaryColumn);

  return (
    <AnimatePresence>
      {open && (
        <div
          className={`admin-drawer-root fixed inset-0 ${zIndexClassName} flex justify-end`}
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
        >
          {/* Fundo externo escurecido com blur */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="admin-drawer-backdrop absolute inset-0 cursor-pointer"
          />

          {/* Painel lateral direito (tela inteira no smartphone) */}
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            style={neonStyle}
            data-neon-intensity={neonIntensity}
            className={`admin-drawer-panel relative w-full h-[100dvh] flex flex-col overflow-hidden ${
              hasTwoColumns ? maxWidthClassName : 'sm:max-w-[600px]'
            } ${
              neonIntensity === 'intense'
                ? 'admin-glow-side-intense'
                : 'admin-glow-side-medium'
            }`}
          >
            {/* Cabeçalho fixo */}
            <header className="admin-drawer-header shrink-0 px-3 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                {icon && (
                  <div className="admin-icon-orb w-10 h-10 rounded-[12px] inline-flex items-center justify-center shrink-0">
                    {icon}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="whitespace-nowrap text-[clamp(1rem,1.9vw,1.15rem)] font-semibold truncate admin-drawer-title">
                      {title}
                    </h2>
                    {badges}
                  </div>
                  {subtitle && (
                    <div className="text-[12px] admin-drawer-subtitle truncate mt-0.5">
                      {subtitle}
                    </div>
                  )}
                </div>
              </div>

              {/* Ações de cabeçalho + Navegação Anterior/Próximo + Fechar */}
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-wrap justify-end">
                {navigation && navigation.total > 1 && (
                  <div
                    className="admin-drawer-nav inline-flex items-center gap-1 p-0.5 rounded-[10px]"
                    aria-label={navigation.label || 'Navegar entre registros'}
                  >
                    <button
                      type="button"
                      onClick={navigation.onPrev}
                      disabled={!navigation.hasPrev}
                      title="Registro anterior (seta esquerda)"
                      aria-label="Anterior"
                      className="admin-btn-compact admin-drawer-nav-btn w-8 h-8 rounded-[8px] inline-flex items-center justify-center cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                    >
                      <ChevronLeft size={16} strokeWidth={1.85} />
                    </button>
                    <span className="px-1.5 text-[12px] font-medium tabular-nums whitespace-nowrap admin-drawer-nav-count">
                      {navigation.currentIndex + 1} / {navigation.total}
                    </span>
                    <button
                      type="button"
                      onClick={navigation.onNext}
                      disabled={!navigation.hasNext}
                      title="Próximo registro (seta direita)"
                      aria-label="Próximo"
                      className="admin-btn-compact admin-drawer-nav-btn w-8 h-8 rounded-[8px] inline-flex items-center justify-center cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                    >
                      <ChevronRight size={16} strokeWidth={1.85} />
                    </button>
                  </div>
                )}

                {headerActions}

                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Fechar painel lateral"
                  title="Fechar (Esc)"
                  className="admin-btn-compact admin-btn-ghost w-9 h-9 rounded-[10px] inline-flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X size={18} strokeWidth={1.85} />
                </button>
              </div>
            </header>

            {/* Corpo principal: 2 colunas em desktop, empilhado e rolável no mobile */}
            {hasTwoColumns ? (
              <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
                {/* Coluna esquerda: Resumo & ações rápidas */}
                <div
                  className={`admin-drawer-summary shrink-0 w-full ${summaryWidthClassName} lg:h-full lg:overflow-y-auto p-3 sm:p-4 space-y-3 scrollbar-hide`}
                >
                  {summaryColumn}
                </div>

                {/* Coluna direita: Detalhes, abas e histórico */}
                <div className="flex-1 min-w-0 lg:h-full lg:overflow-y-auto p-3 sm:p-4 lg:p-5 space-y-3.5 scrollbar-hide">
                  {children}
                </div>
              </div>
            ) : (
              <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 lg:p-5 space-y-3.5 scrollbar-hide">
                {children}
              </div>
            )}

            {/* Rodapé fixo opcional */}
            {footer && (
              <footer className="admin-drawer-footer shrink-0 px-3 sm:px-5 py-3 flex flex-wrap items-center justify-end gap-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                {footer}
              </footer>
            )}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
};
