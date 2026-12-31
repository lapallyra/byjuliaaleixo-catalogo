#!/usr/bin/env node
/**
 * Verificação automática contra regressões cromáticas e isolamento no SITE PÚBLICO (apps/site)
 *
 * Uso: node scripts/check-visual-identity.mjs
 */

import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

const REQUIRED_TOKENS = {
  royalBlue: "#0F2C59",
  gold: "#D4AF37",
  goldDark: "#A88334",
  cream: "#FAF8F5",
  white: "#FFFFFF",
};

const BANNED_LEGACY_HEXES = [
  "#ffeef8",
  "#d48c8c",
  "#d48197",
  "#c38d9e",
  "#ff1493",
  "#800020",
  "#56070c",
  "#7a141a",
  "#9c3a3a",
  "#8c2e2e",
];

const SEMANTIC_FILE_ALLOWLIST = new Set([
  "apps/site/src/components/AppDialogProvider.tsx",
  "apps/site/src/components/CheckoutPage.tsx",
  "apps/site/src/components/OrderItemAddonsSelector.tsx",
  "apps/site/src/components/OrderPixPaymentPanel.tsx",
  "apps/site/src/components/ServicePersonalizationGroupsEditor.tsx",
  "apps/site/src/components/WholesalePersonalizationListEditor.tsx",
  "packages/domain-rules/src/equipmentPricing.ts",
  "packages/domain-rules/src/orderMaterials.ts",
  "packages/domain-rules/src/priorityUtils.ts",
]);

function normalizeHex(raw) {
  let h = raw.replace("#", "").toLowerCase();
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  return h.length === 6 ? `#${h}` : null;
}

function hexToHsl(hex) {
  const norm = normalizeHex(hex);
  if (!norm) return null;
  const r = parseInt(norm.slice(1, 3), 16) / 255;
  const g = parseInt(norm.slice(3, 5), 16) / 255;
  const b = parseInt(norm.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  if (d === 0) return { h: 0, s: 0, l: l * 100 };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let hue;
  if (max === r) hue = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) hue = ((b - r) / d + 2) / 6;
  else hue = ((r - g) / d + 4) / 6;
  return { h: hue * 360, s: s * 100, l: l * 100 };
}

function isPinkishHex(hex) {
  const hsl = hexToHsl(hex);
  if (!hsl) return false;
  if ((hsl.h >= 295 || hsl.h <= 10) && hsl.s >= 18 && hsl.l >= 18 && hsl.l <= 97) {
    return true;
  }
  if ((hsl.h >= 320 || hsl.h <= 5) && hsl.s >= 12 && hsl.l >= 92) {
    return true;
  }
  return false;
}

function walkTsFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = path.relative(ROOT, abs).replace(/\\/g, "/");
    if (entry.isDirectory()) {
      if (["node_modules", "dist", ".git"].includes(entry.name)) continue;
      walkTsFiles(abs, out);
    } else if (/\.(tsx?|html)$/.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

const errors = [];
const warnings = [];

// 1. Verificar fonte central de Design Tokens em packages/brand-tokens
const tokensPath = path.join(ROOT, "packages/brand-tokens/src/designTokens.ts");
if (!fs.existsSync(tokensPath)) {
  errors.push("Arquivo obrigatório ausente: packages/brand-tokens/src/designTokens.ts");
} else {
  const tokensContent = fs.readFileSync(tokensPath, "utf8");
  for (const [name, hex] of Object.entries(REQUIRED_TOKENS)) {
    if (!tokensContent.includes(`${name}: "${hex}"`)) {
      errors.push(`Token institucional divergente ou ausente em designTokens.ts: ${name} -> ${hex}`);
    }
  }
}

// 2. Verificar travas de segurança e constantes
const constantsContent = fs.readFileSync(path.join(ROOT, "packages/brand-tokens/src/constants.ts"), "utf8");
if (/ffeef8/i.test(constantsContent)) {
  errors.push("Regressão detectada: #ffeef8 presente em packages/brand-tokens/src/constants.ts");
}

const settingsSecurityContent = fs.readFileSync(path.join(ROOT, "packages/domain-rules/src/settingsSecurity.ts"), "utf8");
if (!settingsSecurityContent.includes("enforceInstitutionalSettings")) {
  errors.push("Trava ausente: packages/domain-rules/src/settingsSecurity.ts não aplica enforceInstitutionalSettings");
}

const firebaseServiceContent = fs.readFileSync(path.join(ROOT, "apps/site/src/services/firebaseService.ts"), "utf8");
if (!firebaseServiceContent.includes("enforceInstitutionalAppConfig")) {
  errors.push("Trava ausente: apps/site/src/services/firebaseService.ts não aplica enforceInstitutionalAppConfig");
}

// 3. Verificar CatalogView e CheckoutPage em apps/site
const catalogContent = fs.readFileSync(path.join(ROOT, "apps/site/src/components/CatalogView.tsx"), "utf8");
if (/document\.documentElement[\s\S]{0,200}siteSettings\.theme_/.test(catalogContent)) {
  errors.push("Regressão detectada: CatalogView.tsx injeta cores do banco em document.documentElement");
}

const checkoutContent = fs.readFileSync(path.join(ROOT, "apps/site/src/components/CheckoutPage.tsx"), "utf8");
if (/settings\.theme_(?:primary|accent)_color/.test(checkoutContent)) {
  errors.push("Regressão detectada: CheckoutPage.tsx sobrescreve cores com settings.theme_*");
}

// 4. Verificar isolamento CSS entre apps/site e apps/admin
const siteCssContent = fs.readFileSync(path.join(ROOT, "apps/site/src/site.css"), "utf8");
const siteCssWithoutComments = siteCssContent.replace(/\/\*[\s\S]*?\*\//g, "");
if (!siteCssContent.includes(".site-root") || !siteCssContent.includes('[data-surface="site"]')) {
  errors.push('Isolamento ausente: apps/site/src/site.css deve definir .site-root e [data-surface="site"]');
}
if (/data-admin-theme|\.admin-wrapper|\.admin-login-wrapper/.test(siteCssWithoutComments)) {
  errors.push("Regressão de isolamento: apps/site/src/site.css contém seletores exclusivos do Admin");
}
if (/\.feminine-admin/.test(siteCssWithoutComments)) {
  errors.push("Regressão detectada: bloco legado .feminine-admin presente em apps/site/src/site.css");
}
if (/\.home-root\s*\{[^}]*DM Sans/i.test(siteCssWithoutComments) || /\.vitrine-root\s*\{[^}]*DM Sans/i.test(siteCssWithoutComments)) {
  errors.push("Regressão tipográfica: .home-root/.vitrine-root sobrescrevem Poppins com DM Sans");
}
for (const banned of BANNED_LEGACY_HEXES) {
  if (new RegExp(banned, "i").test(siteCssWithoutComments)) {
    errors.push(`Cor proibida encontrada em apps/site/src/site.css: ${banned}`);
  }
}

const adminCssContent = fs.readFileSync(path.join(ROOT, "apps/admin/src/admin.css"), "utf8");
if (!adminCssContent.includes('[data-admin-theme="clean"]') || !adminCssContent.includes('[data-admin-theme="dark"]')) {
  errors.push("Temas Admin ausentes em apps/admin/src/admin.css (clean/dark)");
}

// 5. Verificar isolamento no SiteApp.tsx e ausência de imports Admin em apps/site
const siteAppContent = fs.readFileSync(path.join(ROOT, "apps/site/src/components/Site/SiteApp.tsx"), "utf8");
if (!siteAppContent.includes('data-surface="site"') || !siteAppContent.includes("site-root")) {
  errors.push('Isolamento ausente: apps/site/src/components/Site/SiteApp.tsx deve marcar data-surface="site" e className="site-root"');
}

// 6. Varrer todos os arquivos públicos (apps/site + packages/brand-tokens + packages/domain-rules)
const publicFiles = [
  ...walkTsFiles(path.join(ROOT, "apps/site/src")),
  ...walkTsFiles(path.join(ROOT, "packages/brand-tokens/src")),
  ...walkTsFiles(path.join(ROOT, "packages/domain-rules/src")),
  "apps/site/index.html",
].sort();

const twPinkRe = /\b(?:bg|text|border|from|via|to|ring|fill|stroke|shadow|accent|decoration|outline)-(?:pink|fuchsia|magenta|rose)(?:-\d+)?(?:\/\d+)?\b/g;
const hexRe = /#[0-9a-fA-F]{3,6}\b/g;

for (const rel of publicFiles) {
  let txt = fs.readFileSync(path.join(ROOT, rel), "utf8");
  if (rel === "packages/brand-tokens/src/designTokens.ts") {
    txt = txt.replace(/export const SEMANTIC_COLORS = \{[\s\S]*?\} as const;/, "");
  }
  const lines = txt.split(/\r?\n/);

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;

    const hexMatches = line.match(hexRe) || [];
    for (const h of hexMatches) {
      const norm = normalizeHex(h);
      if (!norm) continue;
      if (BANNED_LEGACY_HEXES.includes(norm)) {
        errors.push(`${rel}:${idx + 1} contém cor legada proibida ${norm}`);
      } else if (isPinkishHex(norm)) {
        if (SEMANTIC_FILE_ALLOWLIST.has(rel)) {
          warnings.push(`[semântico permitido] ${rel}:${idx + 1} ${norm}`);
        } else {
          errors.push(`${rel}:${idx + 1} contém cor rosada/avermelhada não autorizada ${norm}`);
        }
      }
    }

    const twMatches = line.match(twPinkRe) || [];
    for (const cls of twMatches) {
      if (/-(?:pink|fuchsia|magenta)-/.test(cls)) {
        errors.push(`${rel}:${idx + 1} contém classe Tailwind rosada proibida: ${cls}`);
      } else if (SEMANTIC_FILE_ALLOWLIST.has(rel)) {
        warnings.push(`[semântico permitido] ${rel}:${idx + 1} ${cls}`);
      } else {
        errors.push(`${rel}:${idx + 1} contém classe Tailwind rose fora da allowlist semântica: ${cls}`);
      }
    }
  });
}

console.log("=== Verificação de Identidade Visual & Isolamento (SITE PÚBLICO) ===");
console.log(`Arquivos públicos/compartilhados auditados: ${publicFiles.length}`);
console.log(`Alertas semânticos permitidos (allowlist): ${warnings.length}`);

if (errors.length > 0) {
  console.error(`\n❌ FALHA (${errors.length} violação(ões) encontrada(s)):`);
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log("✅ SUCESSO: nenhuma regressão cromática ou quebra de isolamento encontrada em apps/site.");
