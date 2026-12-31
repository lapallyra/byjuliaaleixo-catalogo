# ETAPA 08B — INTEGRAÇÕES DA LA PALLYRA

**Status:** Concluída e validada em ambiente isolado (Firebase + PostgreSQL 88 tabelas)  
**Data:** 2026-12-31  
**Fonte padrão em produção:** `DATA_SOURCE_MODE=firebase` (preservada)  
**Invariante PostgreSQL:** 88 tabelas (zero tabelas adicionadas ou alteradas)

---

## 1. Objetivo

Garantir a compatibilidade operacional das integrações externas, links rastreáveis e documentos imprimíveis da LA PALLYRA tanto no modo `DATA_SOURCE_MODE=firebase` quanto no modo `DATA_SOURCE_MODE=postgres`, preservando:

- Credenciais exclusivamente no backend (`process.env`).
- Compatibilidade total dos endpoints e cobranças Mercado Pago já emitidas.
- Links administrativos sempre direcionados para `https://admin.byjuliaaleixo.online`.
- Regras comerciais, segurança HMAC, anonimização de visitantes e idempotência.
- Zero cobranças reais e zero disparos reais de notificações durante os testes.

---

## 2. Alterações Implementadas

### 2.1. Correções Reais de Compatibilidade Dual-Mode

1. **`transaction.getAll(...refs)` ausente nos adaptadores transacionais**  
   - Arquivos: `apps/api/src/repositories/postgres/PostgresRelationalStore.ts` e `apps/api/src/repositories/firebase/FirestoreRestAdapter.ts`.  
   - Impacto: `orderStockService.ts` invoca `transaction.getAll(...refs)` ao reservar insumos (`reserveOrderStockTx`) após aprovação de pagamento Mercado Pago. Sem esse método, a baixa/reserva automática de estoque falhava silenciosamente (capturada em bloco não bloqueante).  
   - Correção: implementado `getAll(...refs)` em ambos os adaptadores transacionais e no mock de memória dos testes.

2. **Paginação por cursor (`startAfter`) nos adaptadores**  
   - Arquivos: `apps/api/src/repositories/postgres/PostgresRelationalStore.ts` e `apps/api/src/repositories/firebase/FirestoreRestAdapter.ts`.  
   - Correção: implementado `startAfter(...args)` para garantir paridade de paginação por cursor em `GET /api/admin/links?limit=...&cursor=...`.

3. **Alinhamento de colunas PostgreSQL de Links Rastreáveis e Lista de Presentes**  
   - Arquivo: `apps/api/src/repositories/postgres/PostgresRelationalStore.ts`.  
   - Correção: alinhamento exato com `apps/api/src/db/schema.ts` para `trackable_links` (`channelHint`, `lastAccessedAt`), `trackable_links/*/events` (`code`, `accessedAt`, `geo`, `visitorDailyHash`), `trackable_links/*/daily_uniques` (parsing de `${dateKey}_${visitorDailyHash}`, `hitsCount`, `firstSeenAt`) e `giftLists` (`listName`, `message`, `bannerUrl`, `status`, snapshots de itens).

### 2.2. Mercado Pago + Lista de Presentes + Estoque

- Arquivo: `apps/api/src/controllers/paymentController.ts`.
- Adicionado `settleGiftListItemsAfterPaymentApproval(orderDocId, orderData)` executado de forma idempotente após confirmação válida de pagamento, marcando os itens correspondentes em `giftLists` como `"presenteado"` (com `giftedBy`, `buyerName`, `orderId`, `confirmedAt`) e registrando em `audit_logs`.
- Notificação Telegram `payment_confirmed` atualizada para incluir `buildAdminOrderUrl(...)` (`https://admin.byjuliaaleixo.online/pedidos/:code`) e chave determinística `dedupKey: payment_confirmed_${orderDocId}_${paymentId}`.
- Mantidos intactos: PIX individual e reuso, saldo restante legado, validação HMAC (`x-signature`), validação de conta recebedora (`collector_id`), detecção de pagamento divergente/expirado e reserva de estoque via `reserveOrderStockTx`.

### 2.3. Telegram, E-mail (Resend) e WhatsApp

- Arquivo: `apps/api/src/controllers/orderController.ts`.
  - Notificações `payment_confirmed`, `order_canceled` e `order_completed` atualizadas para usar `buildAdminOrderUrl(String(orderCode))` (`https://admin.byjuliaaleixo.online/pedidos/:code`) e `dedupKey` determinística.
- Arquivos: `apps/api/src/services/telegramService.ts`, `apps/api/src/services/pendingOwnershipVerificationService.ts` e `apps/api/src/controllers/paymentController.ts`.
  - Adicionados hooks estritamente isolados para testes (`configureTelegramTransportForTests`, `configureOwnershipDeliveryForTests`, `configureMercadoPagoForTests`), todos permanecendo `null` em execução normal e restaurados em bloco `finally`.

### 2.4. Documentos e Impressão em Monorepo

- Arquivo: `apps/admin/src/utils/pdfGenerator.ts`.
- Ajustado `fetchFontAsBase64` em runtime Node.js para resolver fontes locais em `public/fonts`, `apps/admin/public/fonts` e `apps/site/public/fonts`.

### 2.5. Suíte de Testes Automatizada

- Criado `scripts/test-etapa-08b-integrations.ts` e registrado `"test:etapa08b": "tsx scripts/test-etapa-08b-integrations.ts"` em `package.json`.

---

## 3. Evidências de Validação Dual-Mode (`npm run test:etapa08b`)

Executado em instância Firebase em memória e instância PostgreSQL PGlite isolada com todas as **88 tabelas** migradas via `./drizzle`, com **0 chamadas externas reais**.

| Domínio / Integração | Firebase | PostgreSQL (88 tabelas) | Cobertura Validada |
| --- | :---: | :---: | --- |
| Default `DATA_SOURCE_MODE` | PASS | PASS | Permanece `"firebase"` por padrão |
| Telegram & Notificações | PASS | PASS | Preferências, `getMe`/`getChat`/`sendMessage`, deduplicação (`telegram_dedup`), logs (`telegram_logs`), reenvio, links `https://admin.byjuliaaleixo.online/pedidos/:code`, ocultação do token |
| E-mail (Resend) & WhatsApp | PASS | PASS | Credenciais server-only, desafio de titularidade (e-mail e WhatsApp), código nunca persistido em texto claro, emissão de `ownershipVerificationToken`, helper de link WhatsApp |
| Mercado Pago | PASS | PASS | PIX individual e reuso, saldo restante legado, rejeição de assinatura HMAC inválida, validação de `collector_id`, pagamento divergente, pagamento expirado, idempotência, reserva de estoque (`reserveOrderStockTx`) e baixa da lista de presentes (`giftLists`) |
| Links Rastreáveis (`/r/:codigo`) | PASS | PASS | Criação NFC/QR/campanha, bloqueio anti-open-redirect, redirect `302`, janela anti-flood (5s), deduplicação diária de visitantes únicos, ignorar bots, ausência de IP bruto nos eventos e paginação por cursor (`startAfter`) |
| Documentos & Impressão | PASS | PASS | Cupom térmico **58 mm** em bobina contínua (1 página, altura dinâmica `241 mm → 305 mm`), validação de PIX estático (rejeição de CRC inválido e URL comum), orçamento **A4** (`210 × 297 mm`, PJ com CNPJ + departamento), etiqueta **A6** (`105 × 148 mm`), ficha de produção em lote e histórico de versões vinculado |

---

## 4. Suítes de Regressão Executadas

Todas executadas após as alterações finais com exit code `0`:

- `npm run test:etapa08b` — PASS (Firebase + PostgreSQL 88 tabelas)
- `npm run test:etapa08a` — PASS (10 repositories, site, portal, admin ERP, RBAC, concorrência 409)
- `npm run db:test:schema` — PASS (14/14 verificações relacionais e 88 tabelas)
- `npm run db:test:rls` — PASS (7/7 verificações RLS 88 tabelas + Supabase Storage)
- `npm run auth:test` — PASS (RBAC, rotação/revogação de sessão, PIN e força bruta)
- `npm run security:test` — PASS (TLS PostgreSQL, JWT, rate limit distribuído, uploads, webhook MP)
- `npm run test:domains` — PASS (domínios oficiais, CORS restritivo, `/approval/:code`, Vercel configs)
- `npm run migrate:storage:test` — PASS (10/10 suítes Storage 07B)
- `npm run migrate:pg:test` — PASS (58/58 coleções e 9/9 métricas financeiras reconciliadas)
- `npm run backup:test` — PASS (7/7 suítes de backup)
- `npm run backup:test:recovery` — PASS (5/5 suítes de recuperação/rollback)
- `npm run check:identity` — PASS (154 arquivos auditados, zero regressões cromáticas ou isolamento)

---

## 5. Builds Independentes e Verificação Estática

- `npm run build:site` — concluído com sucesso (`apps/site/dist`)
- `npm run build:admin` — concluído com sucesso (`apps/admin/dist`)
- `npm run build:api` — concluído com sucesso (`apps/api/dist`)
- `npm run lint` (`tsc --noEmit` na raiz, `apps/site`, `apps/admin` e `apps/api`) — validado ao final desta etapa.

---

## 6. Limitações Conhecidas e Pré-requisitos de Produção

- Os testes de integração utilizam transportes simulados para evitar cobranças e mensagens reais; o envio real em produção requer as variáveis server-side configuradas na Vercel (`MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET`, `MERCADOPAGO_COLLECTOR_ID`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `RESEND_API_KEY`, `WHATSAPP_API_URL`, `WHATSAPP_API_TOKEN`, `LINK_HASH_SECRET`).
- A validação dos PDFs em Node.js confirma assinatura binária `%PDF-`, contagem de páginas e dimensões físicas exatas (`58 mm`, `210 × 297 mm`, `105 × 148 mm`); a conferência estética final em impressora térmica física de 58 mm permanece recomendável antes da virada operacional.
- A troca de `DATA_SOURCE_MODE` para `postgres` em produção continua desativada por padrão até conclusão da janela de migração assistida.
