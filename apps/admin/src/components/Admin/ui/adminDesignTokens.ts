import type React from 'react';

/**
 * Design System central e exclusivo da interface ADMINISTRATIVA.
 * Suporta os temas CLEAN (padrão) e DARK (Azul Royal profundo) em padrão
 * Liquid Glass real com apenas DUAS intensidades de neon: MÉDIO e INTENSO.
 *
 * Isolado completamente do SITE PÚBLICO (`.site-root` / `[data-surface="site"]`).
 * Preparado para receber cores e intensidades dinâmicas por status.
 */

export type AdminThemeName = 'clean' | 'dark';

/** Apenas duas intensidades permitidas para emissão neon no painel administrativo. */
export type AdminNeonIntensity = 'medium' | 'intense';

/** Posições direcionais padronizadas do brilho neon. */
export type AdminGlowPlacement = 'bottom' | 'side' | 'fill' | 'none';

/** Tokens RGB prontos para injeção dinâmica por status no próximo estágio. */
export const ADMIN_NEON_RGB = {
  gold: '212, 175, 55',
  royal: '59, 130, 246',
  royalBrand: '15, 44, 89',
  urgentRed: '244, 63, 94',
  emerald: '16, 185, 129',
  amber: '245, 158, 11',
  sky: '56, 189, 248',
} as const;

export const ADMIN_TOKENS = {
  themes: {
    clean: {
      canvas: '#FAF8F5',
      surface: 'rgba(255, 255, 255, 0.80)',
      surfaceElevated: 'rgba(255, 255, 255, 0.92)',
      border: 'rgba(15, 44, 89, 0.14)',
      borderLit: 'rgba(255, 255, 255, 0.96)',
      textPrimary: '#1B2537',
      textHeading: '#0F2C59',
      textSecondary: '#475569',
      textMuted: '#64748B',
      accentPrimary: '#0F2C59',
      accentGold: '#D4AF37',
      accentGoldDark: '#A88334',
    },
    dark: {
      canvas: '#071326',
      surface: 'rgba(12, 29, 58, 0.72)',
      surfaceElevated: 'rgba(16, 38, 74, 0.88)',
      border: 'rgba(212, 175, 55, 0.24)',
      borderLit: 'rgba(147, 197, 253, 0.34)',
      textPrimary: '#F1F5F9',
      textHeading: '#FFFFFF',
      textSecondary: '#CBD5E1',
      textMuted: '#94A3B8',
      accentPrimary: '#3B82F6',
      accentGold: '#F3C84B',
      accentGoldDark: '#D4AF37',
    },
  },
  colors: {
    canvas: '#FAF8F5',
    textPrimary: '#1B2537',
    textSecondary: '#475569',
    textMuted: '#64748B',
    glassSurface: 'rgba(255, 255, 255, 0.82)',
    glassSurfaceElevated: 'rgba(255, 255, 255, 0.94)',
    glassBorder: 'rgba(15, 44, 89, 0.14)',
    accentRoyal: '#0F2C59',
    accentGold: '#D4AF37',
    accentGoldDark: '#A88334',
    success: '#16A34A',
    warning: '#D97706',
    danger: '#F43F5E',
  },
  typography: {
    fontFamily: '"Poppins", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    pageTitle:
      'whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold tracking-[-0.02em] leading-tight truncate admin-heading-color',
    sectionTitle:
      'whitespace-nowrap text-[16px] font-semibold tracking-[-0.01em] leading-snug truncate admin-heading-color',
    label: 'text-[13px] font-medium leading-snug admin-text-secondary',
    body: 'text-[13px] sm:text-[14px] font-normal leading-relaxed admin-text-primary',
    helper: 'text-[12px] font-normal leading-normal admin-text-muted',
    field: 'text-[16px] md:text-[14px] font-normal admin-text-primary',
  },
  dimensions: {
    controlHeight: 'min-h-[44px] md:min-h-[42px] md:h-[42px]',
    buttonHeight: 'min-h-[44px] md:min-h-[38px] md:h-[38px]',
    cardRadius: 'rounded-[14px]',
    controlRadius: 'rounded-[10px]',
  },
  spacing: {
    fieldGap: 'gap-2.5 sm:gap-3',
    sectionGap: 'gap-4',
    sectionStack: 'space-y-4',
    cardPadding: 'p-3 sm:p-4',
    /** Margens responsivas obrigatórias: 38px desktop / 24px tablet / 16px mobile */
    outerPadding: 'px-4 sm:px-6 lg:px-[38px] py-3.5 sm:py-4',
  },
} as const;

export type AdminReflectionTint = 'neutral' | 'rose' | 'lilac' | 'sky' | 'gold' | 'royal' | 'urgent';

export const ADMIN_REFLECTION_CLASS: Record<AdminReflectionTint, string> = {
  neutral: 'admin-glass-surface',
  gold: 'admin-glass-surface admin-glass-tint-gold',
  royal: 'admin-glass-surface admin-glass-tint-royal',
  urgent: 'admin-glass-surface admin-glass-tint-urgent',
  // Aliases preservados para retrocompatibilidade sem reintroduzir tons rosados
  rose: 'admin-glass-surface admin-glass-tint-gold',
  lilac: 'admin-glass-surface admin-glass-tint-royal',
  sky: 'admin-glass-surface admin-glass-tint-royal',
};

/**
 * Converte cor hex (`#RRGGBB`) em tripla RGB (`R, G, B`) para uso em CSS vars neon.
 * Caso receba string já no formato RGB, devolve limpa.
 */
export function toRgbChannels(color?: string | null, fallback: string = ADMIN_NEON_RGB.gold): string {
  if (!color) return fallback;
  const trimmed = color.trim();
  if (/^\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}$/.test(trimmed)) {
    return trimmed;
  }
  const hex = trimmed.replace(/^#/, '');
  const full =
    hex.length === 3
      ? hex
          .split('')
          .map((c) => c + c)
          .join('')
      : hex;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return fallback;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `${r}, ${g}, ${b}`;
}

export interface AdminDynamicNeonProps {
  /** Intensidade luminosa permitida: apenas 'medium' ou 'intense'. */
  neonIntensity?: AdminNeonIntensity;
  /** Cor dinâmica de status em hex ou RGB (ex.: `#10B981` ou `16, 185, 129`). */
  statusColor?: string;
}

/**
 * Gera inline CSS custom properties para permitir cores e intensidades dinâmicas
 * por status sem quebrar o isolamento dos temas CLEAN e DARK.
 */
export function buildAdminNeonStyle(
  statusColor?: string,
  neonIntensity?: AdminNeonIntensity
): React.CSSProperties | undefined {
  if (!statusColor && !neonIntensity) return undefined;
  const style: Record<string, string> = {};
  if (statusColor) {
    style['--admin-neon-rgb'] = toRgbChannels(statusColor);
  }
  if (neonIntensity) {
    style['--admin-neon-intensity'] = neonIntensity;
  }
  return style as React.CSSProperties;
}

export function getAdminGlowClass(
  placement: AdminGlowPlacement,
  intensity: AdminNeonIntensity = 'medium'
): string {
  if (placement === 'none') return '';
  if (placement === 'bottom') {
    return intensity === 'intense' ? 'admin-glow-bottom-intense' : 'admin-glow-bottom-medium';
  }
  if (placement === 'side') {
    return intensity === 'intense' ? 'admin-glow-side-intense' : 'admin-glow-side-medium';
  }
  if (placement === 'fill') {
    return intensity === 'intense' ? 'admin-progress-fill-intense' : 'admin-progress-fill-medium';
  }
  return '';
}
