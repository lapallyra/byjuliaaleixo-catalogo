/**
 * Design System tokens exclusive to the Admin interface (Etapa 85).
 * Pure white (#FFFFFF) canvas with Liquid Glass / Glassmorphism surfaces,
 * subtle pink, lilac, and baby-blue reflections, Poppins typography,
 * and discreet 3D depth.
 */

export const ADMIN_TOKENS = {
  colors: {
    canvas: '#FFFFFF',
    textPrimary: '#1E293B',
    textSecondary: '#64748B',
    textMuted: '#94A3B8',
    glassSurface: 'rgba(255, 255, 255, 0.84)',
    glassSurfaceElevated: 'rgba(255, 255, 255, 0.94)',
    glassBorder: 'rgba(226, 232, 240, 0.82)',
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
    pageTitle: 'text-[24px] font-semibold tracking-[-0.02em] text-[#1E293B] leading-tight',
    sectionTitle: 'text-[16px] font-semibold tracking-[-0.01em] text-[#1E293B] leading-snug',
    body: 'text-[14px] font-normal text-[#1E293B] leading-relaxed',
    helper: 'text-[12px] font-normal text-[#64748B] leading-normal',
    field: 'text-[16px] font-normal text-[#1E293B]',
  },
  dimensions: {
    controlHeight: 'min-h-[42px] h-[42px]',
    cardRadius: 'rounded-[16px]',
    controlRadius: 'rounded-[12px]',
  },
  spacing: {
    tight: 'gap-3',
    normal: 'gap-4',
    relaxed: 'gap-6',
    cardPadding: 'p-5 sm:p-6',
  },
} as const;

export type AdminReflectionTint = 'neutral' | 'rose' | 'lilac' | 'sky';

export const ADMIN_REFLECTION_CLASS: Record<AdminReflectionTint, string> = {
  neutral: 'admin-glass-surface',
  rose: 'admin-glass-surface admin-glass-tint-rose',
  lilac: 'admin-glass-surface admin-glass-tint-lilac',
  sky: 'admin-glass-surface admin-glass-tint-sky',
};
