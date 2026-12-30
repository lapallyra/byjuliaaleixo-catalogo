# Guia de Backup, Rollback e Publicação Definitiva — Madrinha dos Personalizados

Este documento consolida os procedimentos obrigatórios de segurança antes e durante a publicação definitiva em produção (**Firebase + GitHub + Vercel**).

> **REGRA DE OURO:** Não sobrescreva as regras publicadas do Firestore ou do Firebase Storage sem antes exportar e salvar o backup do release ativo em produção e sem autorização explícita para alteração de ambiente produtivo.

---

## 1. Alvos Oficiais de Infraestrutura

- **Projeto Firebase / GCP:** `gen-lang-client-0841512066`
- **Banco Firestore (Named Database):** `ai-studio-c4cc2b71-da7b-4f2b-a88e-7badffe10d83`
- **Bucket Firebase Storage:** `gen-lang-client-0841512066.firebasestorage.app`
- **Domínio / Hosting App:** Vercel (`api/index.ts` para rotas `/api/*` e `/r/*`, SPA em `dist/index.html` via `vercel.json`)
- **Admins Autorizados (Login Google):** `juualleixo@gmail.com`, `lapallyra@gmail.com` (e usuários ativos em `admin_users`)

---

## 2. Backup, Comparação e Rollback das Regras (Firestore e Storage)

Neste ambiente isolado do AI Studio Build não há credenciais autenticadas da CLI do Firebase/GCP (`firebase-tools`) nem acesso ao IAM de produção; portanto, a comparação real e o backup do release atualmente publicado devem ser executados a partir de uma estação autenticada (`firebase login` / `gcloud auth`) com permissão no projeto `gen-lang-client-0841512066`.

### 2.1. Autenticação e Preparação de Diretório de Backup

```bash
mkdir -p .backups/rules/$(date +%Y%m%d-%H%M%S)
BACKUP_DIR=".backups/rules/$(ls -1t .backups/rules | head -n1)"
PROJECT_ID="gen-lang-client-0841512066"
FIRESTORE_DB="ai-studio-c4cc2b71-da7b-4f2b-a88e-7badffe10d83"
STORAGE_BUCKET="gen-lang-client-0841512066.firebasestorage.app"
ACCESS_TOKEN="$(gcloud auth print-access-token)"
```

### 2.2. Exportar Regras Atualmente Publicadas em Produção (Antes de Qualquer Alteração)

1. **Consultar releases ativos na Firebase Rules API:**
```bash
curl -sS -H "Authorization: Bearer $ACCESS_TOKEN" \
  "https://firebaserules.googleapis.com/v1/projects/$PROJECT_ID/releases" \
  > "$BACKUP_DIR/releases.json"
```

2. **Identificar os nomes dos releases ativos:**
   - Firestore (`projects/$PROJECT_ID/releases/cloud.firestore/$FIRESTORE_DB` ou `(default)`)
   - Storage (`projects/$PROJECT_ID/releases/firebase.storage/$STORAGE_BUCKET`)

3. **Baixar os Rulesets publicados e salvar em backup local:**
```bash
# Substitua <FIRESTORE_RULESET_NAME> e <STORAGE_RULESET_NAME> pelos valores de releases.json
curl -sS -H "Authorization: Bearer $ACCESS_TOKEN" \
  "https://firebaserules.googleapis.com/v1/<FIRESTORE_RULESET_NAME>" \
  | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); process.stdout.write(d.source?.files?.[0]?.content || '');" \
  > "$BACKUP_DIR/firestore.production.backup.rules"

curl -sS -H "Authorization: Bearer $ACCESS_TOKEN" \
  "https://firebaserules.googleapis.com/v1/<STORAGE_RULESET_NAME>" \
  | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); process.stdout.write(d.source?.files?.[0]?.content || '');" \
  > "$BACKUP_DIR/storage.production.backup.rules"
```

### 2.3. Comparar Regras Locais vs. Produção Antes de Publicar

```bash
diff -u "$BACKUP_DIR/firestore.production.backup.rules" firestore.rules || true
diff -u "$BACKUP_DIR/storage.production.backup.rules" storage.rules || true
```

**Itens críticos esperados na comparação:**
- Coleções restritivas via Admin SDK: `orders`, `customers`, `giftLists`, `trackable_links`, `customer_completion_tokens`, `payment_settlements`, `payment_reconciliation_pending`, `pending_debt_review_alerts`, `pending_ownership_challenges`.
- Coleções operacionais (`equipamentos`, `insumos`, `insumo_categories`, `insumo_subcategories`, `sku_counters`, `settings` com proteção contra chaves secretas).
- Storage restritivo (`allow read, write: if false` em paths privados `orders/`, `order_pdfs/`, `orcamentos/`, `documents/`, `receipts/`, `sales_personalization/`, `private/` e `allow get` somente imagem/PDF em catálogo público).

### 2.4. Publicação Autorizada das Regras e Índices

Somente após autorização explícita e conferência do `diff`:

```bash
# Publicar regras do Firestore (banco nomeado) e índices
firebase deploy --project "$PROJECT_ID" --only firestore:rules,firestore:indexes

# Publicar regras do Storage
firebase deploy --project "$PROJECT_ID" --only storage
```

> **Atenção:** Se `firebase.json` estiver com `"firestore": { "rules": "firestore.rules" }` sem `"database"`, confirme no output do CLI se o alvo publicado foi o banco `ai-studio-c4cc2b71-da7b-4f2b-a88e-7badffe10d83` ou atualize `firebase.json` apenas sob autorização para incluir `"database": "ai-studio-c4cc2b71-da7b-4f2b-a88e-7badffe10d83"` ou publique pelo Firebase Console > Firestore Database (`ai-studio-...`) > Regras usando o backup salvo.

### 2.5. Procedimento de Rollback Imediato de Regras

Caso qualquer comportamento inesperado ocorra após publicar regras:

```bash
# Opção A — Restaurar release anterior diretamente via API REST do Firebase Rules:
curl -X PATCH -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  "https://firebaserules.googleapis.com/v1/projects/$PROJECT_ID/releases/cloud.firestore%2F$FIRESTORE_DB" \
  -d "{\"release\":{\"name\":\"projects/$PROJECT_ID/releases/cloud.firestore/$FIRESTORE_DB\",\"rulesetName\":\"<FIRESTORE_RULESET_NAME_ANTERIOR>\"}}"

# Opção B — Copiar o backup salvo e republicar:
cp "$BACKUP_DIR/firestore.production.backup.rules" firestore.rules
cp "$BACKUP_DIR/storage.production.backup.rules" storage.rules
firebase deploy --project "$PROJECT_ID" --only firestore:rules,storage
```

---

## 3. Conferência das Variáveis de Ambiente na Vercel (Produção)

Nunca exponha valores secretos ou sobrescreva credenciais existentes sem necessidade. Verifique no painel da **Vercel > Settings > Environment Variables** (ambiente **Production** e **Preview**, quando aplicável) se as variáveis abaixo estão definidas:

| Variável | Obrigatória em Produção | Finalidade |
|---|---|---|
| `FIREBASE_SERVICE_ACCOUNT_KEY` | **Sim** | JSON (ou Base64) da Service Account com acesso ao Admin SDK (`dbAdmin`, `authAdmin`, `storageAdmin`) |
| `MERCADOPAGO_ACCESS_TOKEN` | **Sim** | Token oficial da API Mercado Pago (Checkout Pro e PIX individual) |
| `MERCADOPAGO_WEBHOOK_SECRET` | **Sim** | Validação HMAC `x-signature` obrigatória nos webhooks |
| `MERCADOPAGO_COLLECTOR_ID` | Recomendado | Validação estrita da conta recebedora (`collector_id`) na conciliação |
| `TELEGRAM_BOT_TOKEN` | **Sim** (se Telegram ativo) | Envio de notificações pelo servidor (`@BotFather`) |
| `TELEGRAM_CHAT_ID` | **Sim** (se Telegram ativo) | Destino das notificações do painel no Telegram |
| `ADMIN_SESSION_SECRET` | **Sim** | Assinatura HMAC da sessão administrativa `/api/admin/session` |
| `LINK_HASH_SECRET` | **Sim** | Hash de privacidade de cliques em links rastreáveis (`/r/:codigo`) |
| `OWNERSHIP_TOKEN_SECRET` | **Sim** | Assinatura/HMAC de tokens de verificação de titularidade e recuperação |
| `PUBLIC_APP_URL` | **Sim** | URL canônica pública (ex.: `https://www.byjuliaaleixo.online`) para links e webhooks |
| `RESEND_API_KEY` | Recomendado | Envio de código de verificação por e-mail quando aplicável |
| `EMAIL_FROM` | Recomendado | Remetente oficial dos e-mails transacionais |
| `ADMIN_PIN` | Opcional / Legado | Apenas se houver fluxo servidor que dependa de PIN; **não** confundir com a senha forte do cofre offline do PWA |

---

## 4. Sincronização Definitiva com GitHub e Publicação na Vercel

### 4.1. Sincronização com GitHub

Use o botão **GitHub** no AI Studio (disponibilizado nesta sessão) ou execute localmente após revisar `git status` / `git diff`:

```bash
git status
git add .
git commit -m "chore(release): remove temp admin access, update firebase/@grpc-js, prepare production deploy"
git push origin main
```

### 4.2. Publicação na Vercel (Build + Serverless + PWA Headers)

O arquivo `vercel.json` já preserva:
- Rewrites `/api/(.*)` -> `/api/index` e `/r/(.*)` -> `/api/index`
- SPA fallback `/(.*)` -> `/index.html`
- Headers dedicados para `/admin-manifest.webmanifest` (`Content-Type: application/manifest+json; charset=utf-8`, `Cache-Control: no-cache`) e `/admin-sw.js` (`Service-Worker-Allowed: /admin`, `Cache-Control: no-cache`)

Após push na branch conectada à Vercel (ou via `vercel --prod` sob autorização):
1. Verificar `GET https://<dominio>/api/health` -> HTTP `200 { ok: true }`
2. Abrir **Central de Integrações** no `/admin` (autenticado com Google autorizado) e conferir:
   - Status real do Mercado Pago (`MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET`, `MERCADOPAGO_COLLECTOR_ID`)
   - Teste real do Telegram (`getMe` + `getChat` + `sendMessage`)
3. Validar `/admin` em Android (Chrome) e iPhone (Safari) para instalação do PWA **Madrinha Admin** com cache offline isolado exclusivamente ao escopo `/admin`, mantendo `/` e `/checkout` 100% online.
