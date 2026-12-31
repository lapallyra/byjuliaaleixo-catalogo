# Identidade Visual Obrigatória — Madrinha dos Personalizados (SITE PÚBLICO)

Este documento estabelece as regras permanentes de proteção da identidade visual da loja pública (**SITE**) e seu isolamento total em relação ao painel administrativo (**ADMIN**).

## 1. Fonte Central de Design Tokens

Arquivo obrigatório: `src/config/designTokens.ts`

Paleta institucional exclusiva:

| Token | Código | Uso obrigatório |
| :--- | :--- | :--- |
| `royalBlue` | `#0F2C59` | Títulos, cabeçalhos, botões principais e identidade da marca |
| `gold` | `#D4AF37` | Destaques, bordas nobres, detalhes e acentos |
| `goldDark` | `#A88334` | Acentos de texto dourado com contraste |
| `cream` | `#FAF8F5` | Fundo principal do site |
| `white` | `#FFFFFF` | Superfícies, cartões e áreas elevadas |
| `INSTITUTIONAL_TEXT.base` | `#1B2537` | Texto base de alta legibilidade |

Tipografia oficial:
- Display / destaques: **Mea Culpa**
- Corpo / interface: **Poppins**

## 2. Cores Semânticas Permitidas

Cores semânticas (`SEMANTIC_COLORS`) podem ser usadas **exclusivamente** em alertas, validações, mensagens de erro/sucesso/aviso, indicação de saldo pendente e confirmações destrutivas — nunca como cor de marca, fundo de página ou destaque comercial.

## 3. Proteção Contra Regressões Legadas

Sem excluir ou alterar dados existentes no Firestore:
- `src/utils/settingsSecurity.ts` aplica `enforceInstitutionalSettings` em `pickPublicSiteSettings` (usado tanto no cliente quanto no servidor), impedindo que valores legados (`theme_primary_color`, `theme_accent_color`, `theme_text_color`) sobrescrevam a paleta oficial.
- `src/services/firebaseService.ts` aplica `enforceInstitutionalAppConfig` em `subscribeToAppConfig`, bloqueando `background_color` legado (como `#ffeef8`).
- `src/lib/theme.ts` unifica todos os temas legados (`pallyra`, `guennita`, `mimada`, `tuttymimo`, etc.) exclusivamente nos tokens institucionais.
- `src/components/CatalogView.tsx` não altera `document.documentElement` com dados vindos do banco e aplica os tokens somente no container `[data-surface="site"]` / `.site-root`.
- `src/components/CheckoutPage.tsx` mantém o logo dinâmico da loja, mas bloqueia cores nos tokens institucionais.
- `src/components/CommemorativeCampaignPage.tsx` e `src/components/PromotionalCampaignPage.tsx` sanitizam `theme_color` via `resolveCampaignAccentColor`.

## 4. Isolamento SITE vs ADMIN

- **SITE**: marcado com `data-surface="site"` e classe `.site-root` (`SiteApp.tsx` e rotas públicas independentes em `App.tsx`). Variáveis `--site-*`, `--theme-*` e `--dynamic-*` são travadas nesse escopo.
- **ADMIN**: permanece estritamente isolado em `.admin-wrapper` e `.admin-login-wrapper`, com seletores preparados para os futuros temas `[data-admin-theme="clean"]` e `[data-admin-theme="dark"]`, sem qualquer vazamento para o SITE.
- Regras globais de `html:has(.admin-wrapper)` / `body:has(.admin-wrapper)` possuem guarda `:not(:has(.site-root))`.

## 5. Verificação Automática Obrigatória

Execute antes de publicar ou após qualquer edição visual:

```bash
npm run check:identity
```

O script `scripts/check-visual-identity.mjs` valida os tokens centrais, bloqueio de hexes legados rosados/bordôs, travas de sanitização, tipografia Poppins e isolamento SITE vs ADMIN.
