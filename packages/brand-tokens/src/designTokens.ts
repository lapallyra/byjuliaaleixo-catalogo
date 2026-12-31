/**
 * FONTE CENTRAL E OBRIGATÓRIA DE DESIGN TOKENS — SITE PÚBLICO
 * Madrinha dos Personalizados
 *
 * Esta é a única fonte autorizada de cores, tipografia e travas cromáticas
 * para a loja pública (SITE). Nenhuma configuração legada do banco de dados
 * (ex.: `theme_primary_color`, `theme_accent_color`, `theme_text_color`,
 * `background_color`, `text_color`, `theme_color`) pode sobrescrever a
 * paleta institucional.
 *
 * Os estilos do ADMIN são estritamente isolados por `.admin-wrapper` /
 * `.admin-login-wrapper` e `[data-admin-theme="clean" | "dark"]`, sem
 * qualquer interferência na loja pública.
 */

export const INSTITUTIONAL_PALETTE = {
  /** Azul Royal — cor primária institucional */
  royalBlue: "#0F2C59",
  /** Dourado Nobre — destaque principal */
  gold: "#D4AF37",
  /** Dourado Escuro — acentos de texto e contraste dourado */
  goldDark: "#A88334",
  /** Creme Neutro — fundo institucional principal */
  cream: "#FAF8F5",
  /** Branco — superfícies e cartões */
  white: "#FFFFFF",
} as const;

export const INSTITUTIONAL_TEXT = {
  /** Texto base oficial de alta legibilidade */
  base: "#1B2537",
  /** Texto primário da marca */
  primary: INSTITUTIONAL_PALETTE.royalBlue,
  /** Texto de destaque dourado com contraste */
  accent: INSTITUTIONAL_PALETTE.goldDark,
  /** Texto secundário neutro */
  secondary: "#4A5568",
  /** Texto sobre superfícies escuras (#0F2C59) */
  onPrimary: INSTITUTIONAL_PALETTE.white,
  /** Texto sobre superfícies claras (#FAF8F5 / #FFFFFF) */
  onLight: "#1B2537",
} as const;

export const INSTITUTIONAL_SURFACES = {
  page: INSTITUTIONAL_PALETTE.cream,
  card: INSTITUTIONAL_PALETTE.white,
  elevated: INSTITUTIONAL_PALETTE.white,
  brand: INSTITUTIONAL_PALETTE.royalBlue,
  borderSubtle: "#E8E2D5",
  borderAccent: INSTITUTIONAL_PALETTE.gold,
} as const;

export const INSTITUTIONAL_TYPOGRAPHY = {
  display: '"Mea Culpa", cursive',
  body: '"Poppins", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  serif: '"Playfair Display", serif',
} as const;

/**
 * Cores semânticas preservadas EXCLUSIVAMENTE para alertas, validações,
 * mensagens de erro/sucesso/aviso e ações destrutivas. Nunca devem ser
 * usadas como identidade visual, fundo de página ou destaque de marca.
 */
export const SEMANTIC_COLORS = {
  success: {
    text: "#065F46",
    bg: "#ECFDF5",
    border: "#A7F3D0",
  },
  warning: {
    text: "#92400E",
    bg: "#FFFBEB",
    border: "#FDE68A",
  },
  error: {
    text: "#B8001F",
    bg: "#FEF2F2",
    border: "#FECACA",
  },
  info: {
    text: INSTITUTIONAL_PALETTE.royalBlue,
    bg: INSTITUTIONAL_PALETTE.cream,
    border: INSTITUTIONAL_PALETTE.gold,
  },
} as const;

export const SITE_CSS_VARIABLES: Readonly<Record<string, string>> = {
  "--site-royal": INSTITUTIONAL_PALETTE.royalBlue,
  "--site-gold": INSTITUTIONAL_PALETTE.gold,
  "--site-gold-dark": INSTITUTIONAL_PALETTE.goldDark,
  "--site-cream": INSTITUTIONAL_PALETTE.cream,
  "--site-white": INSTITUTIONAL_PALETTE.white,
  "--site-text": INSTITUTIONAL_TEXT.base,
  "--theme-primary": INSTITUTIONAL_PALETTE.royalBlue,
  "--theme-accent": INSTITUTIONAL_PALETTE.gold,
  "--theme-text": INSTITUTIONAL_TEXT.base,
  "--theme-primary-madrinha": INSTITUTIONAL_PALETTE.royalBlue,
  "--theme-accent-madrinha": INSTITUTIONAL_PALETTE.gold,
  "--theme-text-madrinha": INSTITUTIONAL_TEXT.base,
  "--dynamic-primary": INSTITUTIONAL_PALETTE.royalBlue,
  "--dynamic-accent": INSTITUTIONAL_PALETTE.gold,
  "--dynamic-text": INSTITUTIONAL_TEXT.base,
  "--font-sans": INSTITUTIONAL_TYPOGRAPHY.body,
  "--font-poppins": INSTITUTIONAL_TYPOGRAPHY.body,
  "--font-meaculpa": INSTITUTIONAL_TYPOGRAPHY.display,
  "--font-mea-culpa": INSTITUTIONAL_TYPOGRAPHY.display,
};

const ALLOWED_BRAND_HEX_SET = new Set<string>([
  INSTITUTIONAL_PALETTE.royalBlue.toUpperCase(),
  INSTITUTIONAL_PALETTE.gold.toUpperCase(),
  INSTITUTIONAL_PALETTE.goldDark.toUpperCase(),
  INSTITUTIONAL_PALETTE.cream.toUpperCase(),
  INSTITUTIONAL_PALETTE.white.toUpperCase(),
]);

const ALLOWED_TEXT_HEX_SET = new Set<string>([
  ...ALLOWED_BRAND_HEX_SET,
  INSTITUTIONAL_TEXT.base.toUpperCase(),
]);

/**
 * Normaliza uma string hexadecimal para o formato `#RRGGBB` em maiúsculas.
 * Retorna `null` se não for uma cor hexadecimal válida.
 */
export function normalizeHex(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(trimmed)) {
    return (
      "#" +
      trimmed
        .split("")
        .map((c) => c + c)
        .join("")
        .toUpperCase()
    );
  }
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return "#" + trimmed.toUpperCase();
  }
  return null;
}

export function hexToHsl(
  raw: string
): { h: number; s: number; l: number } | null {
  const hex = normalizeHex(raw);
  if (!hex) return null;
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  if (d === 0) return { h: 0, s: 0, l: l * 100 };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let hue: number;
  if (max === r) {
    hue = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  } else if (max === g) {
    hue = ((b - r) / d + 2) / 6;
  } else {
    hue = ((r - g) / d + 4) / 6;
  }
  return { h: hue * 360, s: s * 100, l: l * 100 };
}

/**
 * Identifica cores rosadas, magenta, fúcsia, malva ou bordô não autorizadas
 * para uso institucional no site público.
 */
export function isDisallowedPinkishHex(raw: unknown): boolean {
  const hex = normalizeHex(raw);
  if (!hex) return false;
  const hsl = hexToHsl(hex);
  if (!hsl) return false;
  if (
    (hsl.h >= 295 || hsl.h <= 10) &&
    hsl.s >= 18 &&
    hsl.l >= 18 &&
    hsl.l <= 97
  ) {
    return true;
  }
  if ((hsl.h >= 320 || hsl.h <= 5) && hsl.s >= 12 && hsl.l >= 92) {
    return true;
  }
  return false;
}

export function isAllowedInstitutionalHex(
  raw: unknown,
  allowTextBase = false
): boolean {
  const hex = normalizeHex(raw);
  if (!hex) return false;
  return allowTextBase
    ? ALLOWED_TEXT_HEX_SET.has(hex)
    : ALLOWED_BRAND_HEX_SET.has(hex);
}

/**
 * Bloqueia qualquer cor fora da paleta institucional (incluindo rosas,
 * bordôs e overrides legados vindos do banco), retornando sempre o token
 * oficial informado como fallback.
 */
export function sanitizeInstitutionalThemeColor(
  raw: unknown,
  fallback: string,
  allowTextBase = false
): string {
  const hex = normalizeHex(raw);
  if (hex && isAllowedInstitutionalHex(hex, allowTextBase)) {
    return hex;
  }
  return fallback;
}

/**
 * Resolve a cor de destaque para campanhas comemorativas e promocionais.
 * Apenas tokens institucionais (Azul Royal, Dourado, Dourado Escuro) são
 * aceitos; qualquer valor legado (ex.: #D48197, #C38D9E, #9C3A3A, #8C2E2E,
 * #1F1F1F) é convertido para o token institucional padrão.
 */
export function resolveCampaignAccentColor(
  raw: unknown,
  fallback: string = INSTITUTIONAL_PALETTE.royalBlue
): string {
  const hex = normalizeHex(raw);
  if (!hex) return fallback;
  if (
    hex === INSTITUTIONAL_PALETTE.royalBlue.toUpperCase() ||
    hex === INSTITUTIONAL_PALETTE.gold.toUpperCase() ||
    hex === INSTITUTIONAL_PALETTE.goldDark.toUpperCase()
  ) {
    return hex;
  }
  return fallback;
}

/**
 * Trava os campos de cor de configurações públicas do site sem modificar nem
 * excluir nenhum dado armazenado no Firestore.
 */
export function enforceInstitutionalSettings<T extends Record<string, any>>(
  input: T | null | undefined
): T {
  const base = (input && typeof input === "object" ? { ...input } : {}) as Record<
    string,
    any
  >;
  base.theme_primary_color = INSTITUTIONAL_PALETTE.royalBlue;
  base.theme_accent_color = INSTITUTIONAL_PALETTE.gold;
  base.theme_text_color = INSTITUTIONAL_TEXT.base;
  return base as T;
}

/**
 * Trava `background_color` e `text_color` de `appConfig/main` para impedir
 * regressões legadas (como `#ffeef8`) sem excluir ou sobrescrever o banco.
 */
export function enforceInstitutionalAppConfig<T extends Record<string, any>>(
  input: T | null | undefined
): T {
  const base = (input && typeof input === "object" ? { ...input } : {}) as Record<
    string,
    any
  >;
  base.background_color = INSTITUTIONAL_PALETTE.cream;
  base.text_color = INSTITUTIONAL_TEXT.base;
  return base as T;
}

/**
 * Aplica os tokens institucionais diretamente no container do SITE público
 * (`.site-root` / `[data-surface="site"]`), evitando poluir o escopo global
 * ou o painel administrativo.
 */
export function applySiteInstitutionalCssVars(
  element: HTMLElement | null | undefined
): void {
  if (!element) return;
  for (const [token, value] of Object.entries(SITE_CSS_VARIABLES)) {
    element.style.setProperty(token, value);
  }
}
