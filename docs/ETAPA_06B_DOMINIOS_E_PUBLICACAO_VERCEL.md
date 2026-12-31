# ETAPA 06B — Domínios, Comunicação e Publicação Independente na Vercel (LA PALLYRA)

Este guia consolida a configuração dos três projetos independentes do monorepo (`apps/site`, `apps/admin`, `apps/api`), a comunicação segura entre origens e os procedimentos de cutover DNS/Vercel sem interromper a operação atual em Firebase.

> **Importante:** Nenhuma alteração externa de DNS, Vercel ou banco de produção é executada automaticamente. Execute a publicação somente mediante autorização formal de cutover.

---

## 1. Mapa Oficial de Domínios e Projetos Vercel

| Aplicação | Diretório Raiz (Vercel Root Directory) | Domínio Principal | Compatibilidade / Alias |
| :--- | :--- | :--- | :--- |
| **SITE** | `apps/site` | `www.byjuliaaleixo.online` | `byjuliaaleixo.online` (redirect 308 para `www.byjuliaaleixo.online` na Vercel) |
| **ADMIN** | `apps/admin` | `admin.byjuliaaleixo.online` | Redireciona `/admin/*` -> `/*` automaticamente |
| **API** | `apps/api` | `api.byjuliaaleixo.online` | Recebe tráfego direto + encaminhamentos `/api/*` e `/r/*` de `www` e `admin` |

---

## 2. Registros DNS Recomendados

No provedor DNS de `byjuliaaleixo.online`:

1. **Apex (`@` / `byjuliaaleixo.online`)** — preservar registro A apontado pela Vercel (`76.76.21.21` ou IP informado pelo painel da Vercel) e configurar na Vercel o redirecionamento 308 do apex para `www.byjuliaaleixo.online` (mantendo o projeto `apps/site` como dono de ambos).
2. **Site (`www`)** — `CNAME` `www` -> `cname.vercel-dns.com` (ou alvo CNAME específico fornecido pelo projeto `apps/site` na Vercel).
3. **Admin (`admin`)** — `CNAME` `admin` -> `cname.vercel-dns.com` (preservar registro existente no projeto `apps/admin`).
4. **API (`api`)** — `CNAME` `api` -> `cname.vercel-dns.com` (novo subdomínio vinculado ao projeto `apps/api`).

---

## 3. Variáveis de Ambiente por Projeto na Vercel

### 3.1 `apps/api` (`api.byjuliaaleixo.online`)
Credenciais sensíveis permanecem **exclusivamente** neste projeto:
- `DATA_SOURCE_MODE=firebase` (durante a transição)
- `PUBLIC_APP_URL=https://www.byjuliaaleixo.online`
- `ADMIN_APP_URL=https://admin.byjuliaaleixo.online`
- `API_APP_URL=https://api.byjuliaaleixo.online`
- `ALLOWED_ORIGINS=https://www.byjuliaaleixo.online,https://byjuliaaleixo.online,https://admin.byjuliaaleixo.online,https://api.byjuliaaleixo.online`
- `FIREBASE_SERVICE_ACCOUNT_KEY`
- `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET`, `MERCADOPAGO_COLLECTOR_ID`
- `ADMIN_PIN`, `ADMIN_SESSION_SECRET`, `OWNERSHIP_TOKEN_SECRET`, `LINK_HASH_SECRET`
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `RESEND_API_KEY`, `EMAIL_FROM`, `WHATSAPP_API_URL`, `WHATSAPP_API_TOKEN`, `GEMINI_API_KEY`
- Variáveis Supabase/PostgreSQL (apenas para ambiente isolado quando ativado)

### 3.2 `apps/site` (`www.byjuliaaleixo.online`)
Somente variáveis públicas `VITE_*` (zero segredos):
- `VITE_API_BASE_URL=https://api.byjuliaaleixo.online`
- `VITE_SITE_URL=https://www.byjuliaaleixo.online`
- `VITE_ADMIN_URL=https://admin.byjuliaaleixo.online`
- `VITE_AUTH_PROVIDER=firebase`

### 3.3 `apps/admin` (`admin.byjuliaaleixo.online`)
Somente variáveis públicas `VITE_*` (zero segredos):
- `VITE_API_BASE_URL=https://api.byjuliaaleixo.online`
- `VITE_SITE_URL=https://www.byjuliaaleixo.online`
- `VITE_ADMIN_URL=https://admin.byjuliaaleixo.online`
- `VITE_AUTH_PROVIDER=firebase`

> **Firebase Auth — Domínios Autorizados:** No console do Firebase Authentication, confirme que `www.byjuliaaleixo.online`, `byjuliaaleixo.online` e `admin.byjuliaaleixo.online` estão na lista de *Authorized domains* para login Google.

---

## 4. Compatibilidade de Links e Webhooks Mercado Pago

1. **Encaminhamento transparente (`/api/:path*` e `/r/:codigo`):**
   - `apps/site/vercel.json` e `apps/admin/vercel.json` aplicam **rewrites** (proxy reverso HTTP na borda da Vercel, não redirect 301/302) para `https://api.byjuliaaleixo.online/api/:path*` e `https://api.byjuliaaleixo.online/r/:codigo`.
   - Webhooks legados enviados pelo Mercado Pago para `https://byjuliaaleixo.online/api/payment/webhook` ou `https://www.byjuliaaleixo.online/api/payment/webhook` preservam método `POST`, corpo JSON bruto e cabeçalhos `x-signature` / `x-request-id`.
   - Novas preferências e cobranças PIX já emitem `notification_url: https://api.byjuliaaleixo.online/api/payment/webhook`.
   - Após confirmar `GET https://api.byjuliaaleixo.online/api/health` com HTTP 200, atualize também a URL de webhook no painel do Mercado Pago para `https://api.byjuliaaleixo.online/api/payment/webhook`.
2. **Rota `/approval/:code` unificada:**
   - A duplicidade entre `App.tsx` e `SiteApp.tsx` foi eliminada; `/approval/:code` e `/conferir-pedido/:code` apontam de forma inequívoca para `OrderReviewPage` com preservação de `?t=...`.
3. **Acesso direto a pedidos administrativos:**
   - Links antigos `https://www.byjuliaaleixo.online/admin/pedidos/:id` redirecionam com 308 para `https://admin.byjuliaaleixo.online/pedidos/:id`.
   - Links `https://admin.byjuliaaleixo.online/admin/pedidos/:id` são normalizados automaticamente para `/pedidos/:id`.
   - Novas notificações do Telegram já emitem `https://admin.byjuliaaleixo.online/pedidos/:id`.

---

## 5. PWA Administrativo e Migração Assistida do Cofre Offline (IndexedDB)

Como o navegador isola o IndexedDB (`madrinha_admin_offline_v1`) por origem, dados locais gravados na origem legada (`byjuliaaleixo.online/admin`) não ficam automaticamente visíveis em `admin.byjuliaaleixo.online`.

### Procedimento Operacional Seguro para Cada Dispositivo Admin
1. **Antes do cutover (na origem antiga):**
   - Abra o painel online e clique em **Sincronizar** na Central Offline para esvaziar a fila pendente no servidor.
   - Caso existam rascunhos locais que não possam ser enviados ainda, abra **Central Offline -> Segurança -> Migração segura entre domínios**, defina uma frase forte (10+ caracteres) e clique em **Exportar cofre criptografado** (`.vault.json` criptografado com AES-256-GCM + PBKDF2-SHA256 600.000 iterações + hash SHA-256, sem expor dados em texto claro).
2. **Após o cutover (em `https://admin.byjuliaaleixo.online`):**
   - Faça login com a mesma conta administrativa e desbloqueie o cofre offline.
   - Reinstale o PWA pelo navegador (ícone/manifesto em escopo raiz `/`, Service Worker `madrinha-admin-shell-v4`).
   - Se exportou um pacote `.vault.json`, abra **Central Offline -> Segurança -> Importar pacote (.vault.json)** com a mesma frase forte. O sistema valida titularidade (`userScope`), integridade SHA-256 e mescla rascunhos/fila de forma idempotente.
   - Após confirmar sincronização, remova o arquivo `.vault.json` do dispositivo.

---

## 6. Ordem Recomendada de Cutover na Vercel

1. Publicar **`apps/api`** e vincular `api.byjuliaaleixo.online`; validar `GET https://api.byjuliaaleixo.online/api/health`.
2. Publicar **`apps/admin`** com `VITE_API_BASE_URL=https://api.byjuliaaleixo.online` e validar login Google, PIN, pedidos e instalação PWA em `admin.byjuliaaleixo.online`.
3. Publicar **`apps/site`** com `VITE_API_BASE_URL=https://api.byjuliaaleixo.online` e validar `www.byjuliaaleixo.online`, redirect do apex, `/r/:codigo`, `/approval/:code`, `/checkout`, `/pagamento-restante/:slug` e `/api/payment/webhook`.
4. Atualizar a URL de webhook no painel do Mercado Pago para `https://api.byjuliaaleixo.online/api/payment/webhook` (com o rewrite legado permanecendo ativo como rede de segurança).
