import React from 'react';

interface AtelierBadgeProps {
  companyId?: string | null;
  className?: string;
  size?: 'xs' | 'sm' | 'md';
  showDot?: boolean;
}

/**
 * Etapa 89 — Empresa Única (Madrinha dos Personalizados):
 * Badges redundantes de origem/ateliê foram removidos globalmente da interface.
 * Mantido como componente no-op apenas por compatibilidade de importação.
 */
export const AtelierBadge: React.FC<AtelierBadgeProps> = () => null;
