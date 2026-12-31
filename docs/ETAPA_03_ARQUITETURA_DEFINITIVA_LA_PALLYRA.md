# ETAPA 03 — Arquitetura Técnica Definitiva | LA PALLYRA 2027

**Status:** Planejamento arquitetural concluído (nenhuma alteração em código-fonte, banco ou produção executada nesta etapa).  
**Base:** Inventários e ferramentas das Etapas **01A**, **01B**, **02A** e **02B**.

---

## 1. Visão Geral e Decisões Técnicas

Um **único repositório GitHub** (monorepo com **npm workspaces**, sem exigir reescrita do stack) organizado em **3 aplicações independentes** e **pacotes compartilhados mínimos**, preservando React 19, TypeScript, Vite 6, Tailwind CSS 4 e Express 5:

| Aplicação | Domínio Oficial | Deploy Vercel | Responsabilidade Principal |
| :--- | :--- | :--- | :--- |
| **`apps/site`** | `www.byjuliaaleixo.online` *(redirect apex → www ou vice-versa definido no DNS)* | Projeto Vercel #1 (SPA estática) | Loja pública, catálogo, Monte Seu Kit, checkout, pagamento restante, aprovação de arte, rastreamento, Lista de Presentes, Portal do Cliente e Estúdio de Mockup (`lazy`). |
| **`apps/admin`** | `admin.byjuliaaleixo.online` | Projeto Vercel #2 (SPA + **PWA standalone** escopo `/`) | Painel administrativo Liquid Glass (Clean/Dark), operação PF/PJ, produção, estoque, financeiro, marketing, impressão térmica e modo offline criptografado. |
| **`apps/api`** | `api.byjuliaaleixo.online` | Projeto Vercel #3 (API serverless/Node Express) | Toda regra crítica, pagamentos Mercado Pago, webhooks, conciliação PIX, links rastreáveis (`/r/:codigo`), uploads/URLs assinadas, Telegram/e-mail/WhatsApp, RBAC e acesso privilegiado ao banco. |

**Por que npm workspaces + 3 projetos Vercel independentes?**
- Zero overhead de ferramentas externas (Turborepo opcional apenas se o tempo de build crescer).
- Falha ou deploy no `admin` nunca derruba o `site` nem os webhooks em `api`.
- Variáveis de ambiente e segredos ficam isolados: **somente `apps/api`** recebe credenciais de banco (`DATABASE_URL`), `service_role`, Mercado Pago, Telegram, Resend e segredos HMAC.
- Elimina o vazamento de bundle observado na Etapa 01A (`index-*.js` de **1,4 MB** + `index-*.css` de **339 KB** + `AdminDashboard` de **2,0 MB**).

---

## 2. Árvore de Diretórios Proposta (Reuso Integral do Código Atual)

```text
lapallyra/
├── package.json                       # npm workspaces: ["apps/*", "packages/*"]
├── apps/
│   ├── site/                          # www.byjuliaaleixo.online
│   │   ├── index.html                 # HTML exclusivo da loja (sem tags/sw do Admin)
│   │   ├── vite.config.ts             # Build independente; code-splitting por rota
│   │   ├── vercel.json                # SPA rewrite + headers de segurança
│   │   └── src/
│   │       ├── main.tsx
│   │       ├── site.css               # APENAS tokens institucionais .site-root
│   │       ├── App.tsx                # Rotas públicas (sem AdminApp nem AdminOrchestrator)
│   │       ├── pages/                 # Migradas de src/components/Site + Home + Catalog + Checkout + cliente
│   │       └── studiomockup/          # Carregado via React.lazy (isola chunk Konva)
│   ├── admin/                         # admin.byjuliaaleixo.online
│   │   ├── index.html                 # Tags PWA + splash standalone (escopo "/")
│   │   ├── vite.config.ts             # Build independente; lazy() em todas as abas
│   │   ├── vercel.json                # Service-Worker-Allowed: / + SPA rewrite
│   │   ├── public/
│   │   │   ├── manifest.webmanifest   # start_url: "/", scope: "/", nome: "LA PALLYRA Admin"
│   │   │   ├── sw.js                  # Cache escopo "/" (versão separada da loja)
│   │   │   └── icons/                 # Ícones oficiais LA PALLYRA
│   │   └── src/
│   │       ├── main.tsx
│   │       ├── admin.css              # APENAS Liquid Glass + temas Clean/Dark
│   │       ├── App.tsx                # Login + AdminDashboard (lazy por módulo)
│   │       ├── modules/               # Abas atuais de src/components/Admin/*
│   │       └── offline/               # adminOffline{Crypto,Store,Sync,Types}.ts + hooks
│   └── api/                           # api.byjuliaaleixo.online
│       ├── vercel.json                # Roteamento /api/* e /r/:codigo
│       ├── package.json
│       └── src/
│           ├── server.ts              # Express 5 + CORS allowlist + rate limit
│           ├── routes/                # Contratos v1 estáveis (/api/*, /r/:codigo)
│           ├── controllers/           # Reuso de src/server/controllers/*
│           ├── middleware/            # Auth Supabase/Firebase bridge + RBAC real
│           ├── services/              # Mercado Pago, Telegram, Resend, Estoque, Storage
│           ├── repositories/          # Camada centralizada (Adapter Firebase -> Postgres)
│           └── db/                    # Drizzle ORM (schema, migrations, ssl: true)
├── packages/
│   ├── contracts/                     # Tipos de domínio, DTOs de API, enums e schemas de validação
│   ├── brand-tokens/                  # Design tokens institucionais (LA PALLYRA) + CompanyId legado
│   ├── domain-rules/                  # Regras puras (cálculos de preço, prazos, PIX EMV, saldos)
│   └── api-client/                    # Cliente HTTP tipado (base URL env, Bearer, retry/idempotência)
├── scripts/
│   ├── check-visual-identity.mjs      # Auditoria automática de isolamento cromático/CSS
│   └── backup/                        # Ferramentas das Etapas 02A e 02B preservadas
└── docs/                              # Documentação técnica e runbooks
```

> **Regra de dependência:** `apps/site` **nunca** pode importar de `apps/admin` nem de `apps/api`. `apps/admin` **nunca** pode importar de `apps/site`. Dependências cruzadas permitidas apenas via `packages/*`.

---

## 3. Como o Isolamento SITE × ADMIN Será Garantido

Elimina diretamente os **5 acoplamentos** diagnosticados na Etapa 01A:

| Acoplamento Atual (01A) | Solução na Nova Arquitetura |
| :--- | :--- |
| `AdminOrchestratorProvider` envolve todo o `App.tsx` | Movido exclusivamente para `apps/admin/src/App.tsx`. |
| `AdminApp` e `SiteApp` importados estaticamente juntos | Aplicações e builds Vite completamente separados em `apps/site` e `apps/admin`. |
| `AuthProvider` importa `lockOfflineKey` (`adminOfflineStore`) | `apps/site` usa `SiteAuthProvider` leve (zero referência offline/admin); bloqueio de cofre fica apenas em `apps/admin`. |
| `index.css` único (339 KB) com loja + Liquid Glass | `site.css` (somente tokens institucionais `#0F2C59`, `#D4AF37`, `#A88334`, `#FAF8F5`, `#FFFFFF`) separado de `admin.css` (Liquid Glass Clean/Dark). |
| `AdminDashboard.tsx` importa 30+ abas estaticamente (2,0 MB) | `React.lazy()` por grupo/aba no Admin e em `/studiomockup` (`konva`) + geradores PDF no Site. |

**Orçamentos de bundle alvo (pós-separação):**
- `apps/site` inicial (JS gzip): **< 250 KB** (sem Konva, sem Recharts, sem jsPDF, sem Admin).
- `apps/admin` inicial (JS gzip): **< 350 KB** (chunks sob demanda por módulo).

---

## 4. Camada de Dados, Storage e Autenticação

- **Banco compartilhado:** **Supabase PostgreSQL** acessado com **Drizzle ORM** (`DATABASE_URL` + SSL obrigatório, substituindo o stub `sql: false` atual).
- **Padrão Repository (migração sem big-bang):** `apps/api/src/repositories/*` expõe interfaces estáveis (`OrderRepository`, `CustomerRepository`, `ProductRepository`, `InventoryRepository`, `FinanceRepository`, etc.) permitindo implementar adaptadores `Postgres*` enquanto o Firebase ainda serve de fallback/origem durante testes paralelos.
- **Proteção no backend:** checkout, baixa/reserva de estoque, geração de SKUs (`FOR UPDATE`), criação/liquidação de pagamentos, webhooks Mercado Pago, `payment_reconciliation_pending`, tokens privados e segredos de API permanecem **exclusivamente** em `apps/api` (usando `service_role` apenas no servidor).
- **Acesso direto no cliente (eliminação dos 16 arquivos da Etapa 01B):** todas as mutações feitas hoje via SDK Firestore cliente (`AuditoriaTab`, `BackupTab`, `DashboardTab`, `GiftListsTab`, `InventoryTab`, `PurchaseOrderForm`, `PurchasesTab`, `SupplierForm`, `UsersTab` e 7 serviços) passam a consumir endpoints autenticados de `apps/api` (ou queries de leitura pública com RLS estrita quando aplicável).
- **Storage:** **Supabase Storage** com 4 buckets (detalhados em `ETAPA_03_MAPA_SCHEMAS_E_CONTRATOS.md`), URLs assinadas para upload direto (contornando o limite de **4,5 MB** da Vercel), validação por **magic bytes** em todos os uploads e **preservação lossless de transparência PNG** (removendo conversão forçada para WebP em `image/png`).
- **Autenticação & RBAC em etapas:**
  - *Fase A (bridge):* `apps/api` aceita Bearer Firebase ID Token durante validação paralela.
  - *Fase B (transição):* Supabase Auth (Google OAuth + e-mail se necessário) com tabela `admin_users` (`role` enum real: `ADMINISTRADOR`, `ATENDIMENTO`, `PRODUCAO`, `FINANCEIRO` — corrigindo a limitação atual de papel único no backend).
  - *Fase C (corte):* vínculo `auth_uid` + tabela `legacy_identity_map` (`firebase_uid` ↔ `supabase_uid`) garantindo zero perda de histórico de clientes e admins.

---

## 5. Comunicação entre Aplicações e Compatibilidade Total

- **Comunicação:** `apps/site` e `apps/admin` comunicam-se com `apps/api` via `packages/api-client` (`VITE_API_BASE_URL=https://api.byjuliaaleixo.online`) usando JSON sobre HTTPS + `Authorization: Bearer <token>` + `Idempotency-Key` em operações financeiras e offline.
- **CORS restrito:** allowlist explícita para `https://www.byjuliaaleixo.online`, `https://byjuliaaleixo.online`, `https://admin.byjuliaaleixo.online` (e URLs de preview controladas), sem wildcard `*` com credenciais.
- **Links e rotas preservadas:**
  - Todas as rotas públicas da loja (`/loja`, `/checkout`, `/ped-:code`, `/pagamento-restante/:slug`, `/acompanhar/:code`, `/conferir-pedido/:code`, `/completar-cadastro/:token`, `/confirmar-titularidade/:token`, `/listadepresentes`, `/minha-experiencia/*`).
  - **Correção obrigatória na separação:** resolver a sobreposição de `/approval/:code` (`OrderReviewPage` em `App.tsx:26` vs `OrderApprovalPage` em `SiteApp.tsx:234`).
  - **Links curtos e webhooks:** `/r/:codigo` e `/api/payment/webhook` mantidos (com proxy/rewrite temporário nos domínios antigos durante a janela de transição para não quebrar links já enviados a clientes nem o webhook cadastrado no Mercado Pago).
  - **Canonicalização:** unificar `publicDomain.ts` em torno de `https://www.byjuliaaleixo.online` e ajustar `adminPwaHtml.ts` / `manifest.webmanifest` / `sw.js` para escopo `/` em `admin.byjuliaaleixo.online`.
  - **Cofre offline criptografado:** manter leitura compatível com `madrinha_admin_offline_v1` e `madrinha_scope:` até que todos os rascunhos locais sejam sincronizados, oferecendo migração assistida quando o `firebase_uid` for vinculado ao `supabase_uid`.
  - **Multi-marca histórica:** preservar `HISTORICAL_COMPANY_IDS` (`madrinha`, `pallyra`, `guennita`, `mimada`, `tuttymimo`) e códigos `MD` na leitura de pedidos/clientes/financeiro.
  - **Correção de segurança/runtime já mapeada:** incluir `process.env.VERCEL` em `isProductionRuntime()` no `paymentController.ts` e remover a supressão global de erros de rede/permissão no `index.html`.

---

## 6. Suporte Nativo às Expansões Aprovadas

| Funcionalidade Aprovada | Como a Arquitetura Suporta |
| :--- | :--- |
| **Múltiplas personalizações por produto e unidade** | Novas tabelas normalizadas `order_item_units` e `order_item_personalizations` (permitem N campos/arquivos por unidade individual dentro de um mesmo item de pedido). |
| **Controle de perdas e retrabalhos** | Tabela `production_losses_reworks` vinculada a `order_id`, `order_item_unit_id`, `insumo_id`/`componente_id`, motivo, quantidade e custo apurado. |
| **Custos previstos e realizados** | Tabela `order_cost_snapshots` com `stage` (`estimated` \| `actual`), separando insumos, componentes, mão de obra, desgaste/manutenção de equipamentos e perdas. |
| **Lucro e prejuízo por pedido** | View/tabela materializada de margem líquida por pedido (`receita_liquida - taxas_mp - custos_realizados - perdas_retrabalhos`), alimentando `FinanceTab` e `ReportsTab`. |
| **Configurações de aparência e status** | Tabela `appearance_status_settings` isolada por escopo (`site` \| `admin` \| `order_status`), sem permitir sobrescrever os tokens institucionais travados da loja pública. |
| **PWA administrativo independente** | `apps/admin` com `manifest.webmanifest`, `sw.js` e ícones próprios no escopo `/` de `admin.byjuliaaleixo.online`. |
| **Identidade visual LA PALLYRA** | Centralizada em `packages/brand-tokens`, pronta para transição controlada de rótulos mantendo IDs históricos intactos. |

---

## 7. Sequência Recomendada de Implantação (Ondas)

1. **Onda 0 — Pré-requisitos (antes de qualquer código de migração):** backup real executado e validado (Etapas 02A/02B), comparação das regras publicadas no Firebase e inventário de env vars na Vercel.
2. **Onda 1 — Fundação Monorepo (sem trocar banco):** criar `packages/*` e separar `apps/site`, `apps/admin` e `apps/api` ainda apontando para o Firebase atual; resolver `/approval/:code` e escopo `/` do PWA Admin.
3. **Onda 2 — Banco Supabase + Storage:** provisionar PostgreSQL/Drizzle + RLS + buckets Storage (com preservação PNG lossless e upload direto assinado); aplicar migrations incluindo tabelas de expansão.
4. **Onda 3 — Carga Ensaio & Dual-Read/Shadow:** importar backup validado em staging Supabase, rodar `backup:reconcile`, validar departamentos PJ, valores financeiros, `pf_*` e subcoleções.
5. **Onda 4 — Cutover Controlado:** janela de congelamento, delta final, conciliação reversa pronta (plano Etapa 02B), troca de `apps/api` para PostgreSQL e atualização de DNS/webhooks.
6. **Onda 5 — Expansão & Rebrand LA PALLYRA:** ativar personalização por unidade, perdas/retrabalhos, lucro/prejuízo por pedido, migração assistida de cofres offline e atualização final de marca.

---

## 8. Principais Riscos e Mitigações

| Risco | Impacto | Mitigação |
| :--- | :--- | :--- |
| Quebra de webhooks Mercado Pago ou links `/r/:codigo` antigos | Alto | Manter proxy/rewrite compatível nos paths antigos até 100% dos links/webhooks migrarem. |
| Perda de rascunhos no cofre offline na troca Firebase → Supabase Auth | Alto | Tabela `legacy_identity_map` + manter derivação `madrinha_scope:` até sincronização completa da fila. |
| Fusão acidental de departamentos PJ com mesmo CNPJ | Alto | Modelar `customers` sem `UNIQUE(cnpj)` global (chave composta / `parent_cnpj` + `department`). |
| Perda de transparência em PNGs no checkout/admin | Médio | Desabilitar conversão forçada para WebP em PNGs com alfa e validar magic bytes no `apps/api`. |
| Estouro do limite de 4,5 MB na Vercel | Médio | Upload direto para Supabase Storage via URL assinada emitida pela `apps/api`. |
| Downtime em erro pós-cutover | Alto | Seguir plano de rollback da Etapa 02B preservando pedidos/pagamentos pós-corte. |
