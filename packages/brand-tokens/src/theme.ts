import { INSTITUTIONAL_PALETTE, INSTITUTIONAL_TEXT } from "./designTokens.js";

export interface Theme {
  bg: string;
  primaryColor: string;
  accentColor: string;
  accentGlow: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textVeryMuted: string;
  borderLine: string;
  cardBg: string;
  cardHover: string;
  searchBg: string;
  inputPlaceholder: string;
  sidebarBg: string;
  btnPrimary: string;
  btnSecondary: string;
  btnSecondaryText: string;
  categoryActive: string;
  categoryInactive: string;
  specialText: string;
  specialHighlight: string;
  specialBg: string;
  specialBorder: string;
  specialBtn: string;
  specialAddBtn: string;
  cartBadge: string;
  gradientText: string;
  cartBtn: string;
  cartIcon: string;
  neonBorder: string;
  neonPulse: string;
  logoUrl?: string;
  whatsapp?: string;
}

/**
 * Tema institucional único e obrigatório para o site público.
 * Todos os identificadores legados (pallyra, guennita, mimada, tuttymimo, etc.)
 * são mantidos apenas por compatibilidade de importação e resolvem
 * exclusivamente para a paleta oficial da Madrinha dos Personalizados.
 */
const INSTITUTIONAL_PUBLIC_THEME: Theme = {
  bg: 'bg-[#FAF8F5]',
  primaryColor: INSTITUTIONAL_PALETTE.royalBlue,
  accentColor: INSTITUTIONAL_PALETTE.gold,
  accentGlow: 'rgba(212, 175, 55, 0.25)',
  textPrimary: 'text-[#1B2537]',
  textSecondary: 'text-[#1B2537]/75',
  textMuted: 'text-[#1B2537]/45',
  textVeryMuted: 'text-[#1B2537]/25',
  borderLine: 'border-[#D4AF37]/30',
  cardBg: 'bg-[#FFFFFF]',
  cardHover: 'hover:border-[#D4AF37]/60 hover:shadow-xl',
  searchBg: 'bg-[#FAF8F5]',
  inputPlaceholder: 'placeholder:text-[#1B2537]/40',
  sidebarBg: 'bg-[#FFFFFF]',
  btnPrimary: 'bg-[#0F2C59] text-[#FFFFFF] hover:bg-[#0F2C59]/90',
  btnSecondary: 'bg-[#FFFFFF] border-[#D4AF37]/40 text-[#0F2C59] hover:bg-[#FAF8F5]',
  btnSecondaryText: 'text-[#0F2C59]/75 hover:text-[#0F2C59]',
  categoryActive: 'text-[#FFFFFF] bg-[#0F2C59] border-none shadow-sm',
  categoryInactive: 'text-[#1B2537]/65 hover:text-[#0F2C59] hover:bg-[#0F2C59]/5',
  specialText: 'text-[#A88334]',
  specialHighlight: 'text-[#D4AF37]',
  specialBg: 'bg-[#0F2C59]/5',
  specialBorder: 'border-[#D4AF37]/40',
  specialBtn: 'bg-[#0F2C59] text-[#FFFFFF] hover:bg-[#0F2C59]/90',
  specialAddBtn: 'bg-[#D4AF37] text-[#0F2C59] hover:bg-[#A88334] hover:text-[#FFFFFF]',
  cartBadge: 'bg-[#0F2C59] text-[#FFFFFF] border-none',
  gradientText: 'text-[#0F2C59]',
  cartBtn: 'bg-[#0F2C59] text-[#FFFFFF] shadow-lg',
  cartIcon: 'text-[#FFFFFF]',
  neonBorder: 'border-[#D4AF37]/50 shadow-sm',
  neonPulse: 'shadow-none',
};

// Re-exportado para garantir rastreabilidade direta ao token oficial de texto.
export const INSTITUTIONAL_THEME_TEXT_HEX = INSTITUTIONAL_TEXT.base;

export const themes: Record<string, Theme> = {
  madrinha: INSTITUTIONAL_PUBLIC_THEME,
  pallyra: INSTITUTIONAL_PUBLIC_THEME,
  guennita: INSTITUTIONAL_PUBLIC_THEME,
  mimada: INSTITUTIONAL_PUBLIC_THEME,
  tuttymimo: INSTITUTIONAL_PUBLIC_THEME,
  tuttyMimo: INSTITUTIONAL_PUBLIC_THEME,
  mimadaSim: INSTITUTIONAL_PUBLIC_THEME,
  comAmorGuennita: INSTITUTIONAL_PUBLIC_THEME,
  laPallyra: INSTITUTIONAL_PUBLIC_THEME,
};

export const getTheme = (companyId?: string): Theme => {
  if (!companyId || companyId === 'madrinha' || companyId === 'all') {
    return themes.madrinha;
  }
  return themes[companyId] || themes.madrinha;
};
