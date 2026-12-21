/**
 * Design System tokens exclusive to the Admin interface.
 * Pure white (#FFFFFF) canvas with discreet Liquid Glass surfaces,
 * subtle rose, lilac, and sky reflections, Poppins typography,
 * and standardized responsive spacing & proportions.
 */

export const ADMIN_TOKENS = {
  colors: {
    canvas: '#FFFFFF',
    textPrimary: '#1E293B',
    textSecondary: '#64748B',
    textMuted: '#94A3B8',
    glassSurface: 'rgba(255, 255, 255, 0.88)',
    glassSurfaceElevated: 'rgba(255, 255, 255, 0.96)',
    glassBorder: 'rgba(226, 232, 240, 0.85)',
    reflectionPink: 'rgba(244, 114, 182, 0.14)',
    reflectionLilac: 'rgba(192, 132, 252, 0.13)',
    reflectionSky: 'rgba(125, 211, 252, 0.15)',
    accentRose: '#DB2777',
    accentLilac: '#8B5CF6',
    accentSky: '#0284C7',
    success: '#16A34A',
    warning: '#D97706',
    danger: '#DC2626',
  },
  typography: {
    fontFamily: '"Poppins", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    pageTitle:
      'whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold tracking-[-0.02em] text-[#1E293B] leading-tight truncate',
    sectionTitle:
      'whitespace-nowrap text-[16px] font-semibold tracking-[-0.01em] text-[#1E293B] leading-snug truncate',
    label: 'text-[13px] font-medium text-[#334155] leading-snug',
    body: 'text-[13px] sm:text-[14px] font-normal text-[#1E293B] leading-relaxed',
    helper: 'text-[12px] font-normal text-[#64748B] leading-normal',
    field: 'text-[16px] md:text-[14px] font-normal text-[#1E293B]',
  },
  dimensions: {
    controlHeight: 'min-h-[44px] md:min-h-[42px] md:h-[42px]',
    buttonHeight: 'min-h-[44px] md:min-h-[38px] md:h-[38px]',
    cardRadius: 'rounded-[12px]',
    controlRadius: 'rounded-[10px]',
  },
  spacing: {
    fieldGap: 'gap-2.5 sm:gap-3',
    sectionGap: 'gap-4',
    sectionStack: 'space-y-4',
    cardPadding: 'p-3 sm:p-4',
    outerPadding: 'px-3 sm:px-4 lg:px-5 py-3.5 sm:py-4',
  },
} as const;

export type AdminReflectionTint = 'neutral' | 'rose' | 'lilac' | 'sky';

export const ADMIN_REFLECTION_CLASS: Record<AdminReflectionTint, string> = {
  neutral: 'admin-glass-surface',
  rose: 'admin-glass-surface admin-glass-tint-rose',
  lilac: 'admin-glass-surface admin-glass-tint-lilac',
  sky: 'admin-glass-surface admin-glass-tint-sky',
};
