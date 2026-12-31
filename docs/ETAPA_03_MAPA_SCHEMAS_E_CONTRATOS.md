# ETAPA 03 — Mapa de Schemas, Storage, Contratos e Deploy Vercel | LA PALLYRA 2027

Documento complementar a `ETAPA_03_ARQUITETURA_DEFINITIVA_LA_PALLYRA.md`.

---

## 1. Mapeamento Firestore → Supabase/PostgreSQL

| Grupo | Coleções Firestore (Origem) | Tabelas PostgreSQL (Destino) | RLS / Acesso |
| :--- | :--- | :--- | :--- |
| **Identidade & RBAC** | `admin_users`, Firebase Auth | `admin_users` (`auth_uid`, `email`, `role` enum, `active`), `legacy_identity_map` (`firebase_uid`, `supabase_uid`, `source_email`) | Admin/Servidor |
| **Configurações** | `public_settings`, `appConfig`, `settings`, `crmSettings` | `public_settings`, `app_config`, `system_settings`, `crm_settings`, **`appearance_status_settings`** *(expansão)* | Público (`SELECT` estrito) / Staff (`system_settings`) |
| **Clientes & CRM** | `customers`, `customer_completion_tokens`, `memories`, `pending_debt_review_alerts`, `pending_ownership_challenges` | `customers` (**sem `UNIQUE(cnpj)` global**; `company_id`, `cpf_cnpj`, `department`, `parent_cnpj`, `auth_uid`), `customer_completion_tokens`, `memories`, `pending_debt_review_alerts`, `pending_ownership_challenges` | Cliente (`auth_uid`) / Staff / `service_role` |
| **Catálogo & Mídia** | `products`, `addons`, `prizes`, `coupons`, `product_collections`, `product_campaigns`, `campaigns`, `promotional_campaigns`, `datas_comemorativas`, `product_categories`, `product_subcategories`, `product_types`, `media_folders`, `media_files` | Tabelas homônimas com FKs reais (`category_id` → `subcategory_id` → `type_id`), `product_addons` (N:N), `product_bom_items`, `product_variations` (`JSONB` ou normalizada) | Público (`SELECT` ativo) / Staff via API |
| **Pedidos & Expansão** | `orders`, `orders/{id}/versions`, `giftLists` | `orders` (`legacy_company_id`, `order_code`, `idempotency_key_hash`), `order_versions`, `order_items`, **`order_item_units`**, **`order_item_personalizations`**, **`order_cost_snapshots`**, `gift_lists`, `gift_list_items` | Servidor (`service_role`) / Staff (`SELECT`) / Cliente (via API) |
| **Produção & Estoque** | `insumos`, `insumo_movements`, `insumo_categories`, `insumo_subcategories`, `componentes`, `componente_movements`, `purchase_orders`, `suppliers`, `equipamentos`, `productionBatches`, `sku_counters`, `checklist`, `events` | Tabelas homônimas + **`production_losses_reworks`** *(expansão)* + `sku_counters` (atualização atômica `FOR UPDATE`) | Staff / Servidor |
| **Financeiro & Pagamentos** | `finance`, `monthly_profit_history`, `payment_settlements`, `payment_reconciliation_pending` | `finance_entries`, `monthly_profit_history`, `payment_settlements` (`PK: mp_${paymentId}`), `payment_reconciliation_pending` (`PK: mp_${paymentId}`), view `order_profit_loss_summary` | Staff (`SELECT`/revisão) / Servidor (escrita) |
| **Marketing & Público** | `suggestions`, `checkout_funnel_logs`, `feedbacks`, `reviews`, `trackable_links` + `events` + `daily_uniques` | `suggestions`, `checkout_funnel_logs`, `feedbacks`, `reviews`, `trackable_links`, `trackable_link_events`, `trackable_link_daily_uniques` | Público controlado / Servidor |
| **Arquivos & Mensageria** | `personalization_files`, `system_notifications`, `telegram_logs`, `telegram_dedup`, `audit_logs` | `personalization_files`, `system_notifications`, `telegram_logs`, `telegram_dedup` (PK idempotente), `audit_logs` | Servidor / Staff (`SELECT`) |

### Índices Obrigatórios (equivalentes a `firestore.indexes.json`)
- `orders (company_id, created_at DESC)` e `orders (company_id, status, created_at DESC)`
- `orders (order_code)` UNIQUE e `orders (idempotency_key_hash)` UNIQUE (parcial `WHERE NOT NULL`)
- `products (company_id, category_id)`
- `customers (company_id, name)` e índice **não-único** `customers (cpf_cnpj)` para agrupamento de departamentos PJ
- `finance_entries (company_id, entry_date DESC)`
- `trackable_links (campaign, created_at DESC)`, `(active, created_at DESC)` e `(campaign, active, created_at DESC)`

---

## 2. Mapa de Buckets no Supabase Storage

| Bucket | Visibilidade | Origem Firebase Storage | Regra Obrigatória |
| :--- | :--- | :--- | :--- |
| **`public-catalog`** | Pública (`GET`) | `products/`, `kits/`, `addons/`, `catalogos/`, `campaigns/`, `collections/`, `promotional_campaigns/`, `datas_comemorativas/`, `sobrenos/` | Upload apenas via `apps/api`; **PNG com canal alfa preservado sem conversão para WebP**. |
| **`public-media`** | Pública (`GET`) | `media_center/`, `pix/` (incl. QR térmico PNG) | Validação de magic bytes (PNG/JPEG/WEBP/PDF); download individual sem listagem aberta. |
| **`private-personalization`** | Privada (Signed URL) | `sales_personalization/private/pf_*` | Upload via signed upload URL (evita limite 4,5 MB Vercel), leitura assinada 24h sessão / 30min admin, **preservação PNG lossless**. |
| **`private-documents`** | Privada (Signed URL) | `orders/`, `order_pdfs/`, `orcamentos/`, `documents/`, `receipts/`, `private/` | Acesso restrito a Admin/Servidor via `apps/api`. |

---

## 3. Contratos de API Estáveis (`apps/api` — `api.byjuliaaleixo.online`)

- Versionamento progressivo: manter os paths atuais (`/api/*` e `/r/:codigo`) estáveis durante toda a migração; novas expansões podem adotar `/api/v1/*` ou sub-rotas retrocompatíveis:
  - `/api/admin/orders/:id/units/:unitId/personalizations` *(expansão)*
  - `/api/production/losses` *(perdas e retrabalhos)*
  - `/api/finance/orders/:id/profit-loss` *(custos previstos vs realizados + lucro/prejuízo)*
  - `/api/admin/appearance-settings` *(aparência e status)*
  - `/api/storage/signed-upload` *(upload direto para Supabase Storage com magic bytes + política PNG)*
- Cabeçalhos padrão: `Authorization: Bearer <token>`, `Idempotency-Key` (em criações offline/financeiras), `X-Request-Id` (observabilidade sem PII).

---

## 4. Matriz de Projetos Independentes na Vercel

| Projeto Vercel | Root Directory | Domínio | Variáveis de Ambiente Permitidas (somente nomes) |
| :--- | :--- | :--- | :--- |
| **`lapallyra-site`** | `apps/site` | `www.byjuliaaleixo.online` | `VITE_API_BASE_URL`, `VITE_PUBLIC_ORIGIN`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` *(somente se leitura direta pública)* |
| **`lapallyra-admin`** | `apps/admin` | `admin.byjuliaaleixo.online` | `VITE_API_BASE_URL`, `VITE_ADMIN_ORIGIN`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` |
| **`lapallyra-api`** | `apps/api` | `api.byjuliaaleixo.online` | `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ALLOWED_CORS_ORIGINS`, `PUBLIC_APP_URL`, `ADMIN_APP_URL`, `ADMIN_SESSION_SECRET`, `LINK_HASH_SECRET`, `OWNERSHIP_TOKEN_SECRET`, `PERSONALIZATION_FILE_SECRET`, `INTERNAL_PAYMENT_SECRET`, `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_COLLECTOR_ID`, `MERCADOPAGO_WEBHOOK_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `RESEND_API_KEY`, `EMAIL_FROM`, `WHATSAPP_API_URL`, `WHATSAPP_API_TOKEN` |

> **Regra de segurança:** Nenhuma chave `SERVICE_ROLE`, token Mercado Pago, Telegram, Resend ou `DATABASE_URL` é exposta em `apps/site` ou `apps/admin`.
