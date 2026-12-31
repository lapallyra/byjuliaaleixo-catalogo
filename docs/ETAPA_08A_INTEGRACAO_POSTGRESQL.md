# ETAPA 08A — INTEGRAÇÃO FUNCIONAL POSTGRESQL (LA PALLYRA)

**Data de conclusão:** 2026-12-31  
**Escopo:** Integração funcional completa do site público (`apps/site`), painel administrativo ERP (`apps/admin`), camada compartilhada (`packages/api-client`) e backend (`apps/api`) à arquitetura PostgreSQL de **88 tabelas**, mantendo paridade integral entre `DATA_SOURCE_MODE=firebase` e `DATA_SOURCE_MODE=postgres`.  
**Estado de produção preservado:** `DATA_SOURCE_MODE=firebase` permanece como **padrão oficial** no ambiente publicado até autorização expressa de virada.

---

## 1. Resumo Arquitetural

### 1.1 Seleção Consistente de Fonte de Dados (`DATA_SOURCE_MODE`)
- **`apps/api/src/repositories/dataSourceContext.ts`** centraliza o roteamento por ambiente:
  - `getActiveDataSourceMode()` retorna `"firebase"` por padrão, com suporte explícito a `"postgres"` via `DATA_SOURCE_MODE=postgres`.
  - `activeDb` expõe um proxy uniforme para todos os controladores, serviços e utilitários do backend, delegando automaticamente para o **Firestore Admin SDK** em `firebase` ou para o **`PostgresRelationalStore`** (sobre as 88 tabelas relacionais reais) em `postgres`.
  - `getActiveRepositoryRegistry()` retorna o `IRepositoryRegistry` completo de 10 repositórios compatível com a fonte ativa.
  - Suporte a injeção isolada em testes (`setActiveDataSourceForTesting` / `resetActiveDataSourceForTesting`) sem tocar no ambiente publicado.

### 1.2 Paridade Integral dos 10 Repositórios (`IRepositoryRegistry`)
Implementações completas e equivalentes em `FirebaseRepositories.ts` e `PostgresRepositories.ts`:

| # | Repositório | Cobertura Funcional | Firebase | PostgreSQL (88 tabelas) |
|---|---|---|---|---|
| 1 | `companies` | Listagem e gestão das 6 empresas históricas/oficiais (`madrinha`, `lapallyra`, `pallyra`, `guennita`, `mimada`, `tuttymimo`) | Completo | Completo |
| 2 | `legacyMappings` | Rastreabilidade `firebaseCollection/firebaseDocId -> postgresTable/postgresRecordId` | Completo | Completo |
| 3 | `customers` | Clientes PF e PJ com **isolamento multi-departamento no mesmo CNPJ** (`cpfCnpj + departmentKey`), contatos, endereços, notas e memórias | Completo | Completo |
| 4 | `products` | Produtos, variações, opções, faixas de atacado, adicionais disponíveis e composição de kits | Completo | Completo |
| 5 | `orders` | Criação idempotente de pedidos com itens, **unidades individuais** (`order_item_units`), **personalizações por unidade/grupo** (`order_item_personalizations`), versões e leitura detalhada | Completo | Completo |
| 6 | `inventory` | Insumos, componentes fabricados, composição recursiva com **detecção/bloqueio de ciclos**, conversão de unidades com normalização de aliases legados (`UN -> unid`, etc.), movimentação idempotente, equipamentos e recebimento de compras com custo médio ponderado | Completo | Completo |
| 7 | `productionLosses` | Registro idempotente de perdas e retrabalhos vinculados a pedido/unidade com impacto de custo | Completo | Completo |
| 8 | `finance` | Pagamentos de pedido, snapshot de custos/margens realizados, liquidação idempotente do Mercado Pago e abertura de pendência de conciliação em divergências | Completo | Completo |
| 9 | `integrations` | Logs e deduplicação do Telegram, filas de mensagens e histórico | Completo | Completo |
| 10 | `auth` | Usuários administrativos (`admin_users`), vínculos `legacy_identity_map`, validação de perfil ativo e papéis RBAC | Completo | Completo |

### 1.3 Adaptador Relacional PostgreSQL (`PostgresRelationalStore.ts`)
- Mapeia todas as coleções de domínio e subcoleções (`orders/*/versions`, `trackable_links/*/events`, `trackable_links/*/daily_uniques`) diretamente sobre as **88 tabelas PostgreSQL** aprovadas nas Etapas 04 e 05 (**zero tabelas novas criadas**).
- Garante `SET LOCAL TIME ZONE 'America/Sao_Paulo'` e `SET LOCAL app.backend_service = 'true'` em toda transação.
- Propaga contexto transacional via `AsyncLocalStorage` (eliminando deadlocks em leituras aninhadas dentro de `runTransaction` tanto em PGlite quanto em pools PostgreSQL/Supabase).
- Utiliza `SAVEPOINT` para espelhamento auxiliar de coleções secundárias sem abortar a transação principal em caso de divergência de formato legado.
- Suporta `docRef.create()` atômico (compatível com o código de erro `ALREADY_EXISTS` usado na geração de códigos curtos únicos de links rastreáveis).

### 1.4 Barramento de Tempo Real (`realtimeEventBus.ts` + SSE)
- Substitui os listeners `onSnapshot` diretos do SDK Firestore por um barramento de eventos de domínio no backend (`publishRealtimeDomainEvent`) exposto via **Server-Sent Events (SSE)**:
  - `GET /api/realtime/public` (somente coleções comerciais públicas autorizadas)
  - `GET /api/realtime/admin` (protegido por sessão administrativa autenticada, PIN verificado e RBAC por coleção)
- No painel administrativo (`apps/admin/src/services/backendDataStore.ts`), `onSnapshot` escuta o stream SSE autenticado com reconexão automática e fallback seguro de sincronização.

---

## 2. Endpoints Implementados e Adaptados

### 2.1 Novos Endpoints Unificados (`domainDataController.ts` + `routes/api.ts`)

| Método | Rota | Acesso / Segurança | Finalidade |
|---|---|---|---|
| `GET` | `/api/system/data-source` | Público (metadado mínimo) | Informa modo ativo (`firebase` \| `postgres`) e prontidão |
| `GET` | `/api/public/store/:collection` | Público (allowlist + sanitização) | Leitura de catálogo ativo, categorias, subcategorias, tipos, coleções, campanhas, datas comemorativas, adicionais, cupons, prêmios, avaliações, feedbacks e configurações públicas (removendo custos internos, BOM, margens e tokens) |
| `GET` | `/api/public/store/:collection/:id` | Público (allowlist + sanitização) | Leitura sanitizada de item individual |
| `POST` | `/api/public/feedbacks` | Público | Envio de avaliações e feedbacks de clientes |
| `POST` | `/api/public/suggestions` | Público | Envio de sugestões pela vitrine |
| `POST` | `/api/public/checkout-funnel` | Público | Telemetria de etapas do funil de checkout |
| `GET/POST/PATCH/DELETE` | `/api/customer/portal/:collection(/:id)` | Cliente autenticado (Bearer verificado + titularidade) | Gestão isolada de memórias, endereços, notas e registros do próprio cliente (bloqueio `403` entre clientes distintos) |
| `PUT` | `/api/customer/favorites` | Cliente autenticado | Sincronização de favoritos da conta |
| `PUT` | `/api/customer/cart` | Cliente autenticado | Sincronização do carrinho da conta |
| `GET/POST/PATCH/DELETE` | `/api/admin/domain/:collection(/:id)` | Admin autenticado + PIN + RBAC por módulo | CRUD administrativo centralizado com controle de concorrência otimista (`expectedUpdatedAt` / `expectedVersion` -> `409 CONCURRENCY_CONFLICT`) |
| `GET` | `/api/admin/domain/:collection/:id/:subcollection` | Admin autenticado + PIN + RBAC | Leitura de subcoleções (versões de pedido, eventos de links rastreáveis, etc.) |
| `POST` | `/api/admin/domain/batch` | Admin autenticado + PIN + RBAC em cada operação | Commit atômico em lote para múltiplas coleções ERP (até 400 operações) |
| `GET` | `/api/realtime/public` | Público (allowlist) | Stream SSE de atualização da loja pública |
| `GET` | `/api/realtime/admin` | Admin autenticado + PIN + RBAC | Stream SSE de atualização em tempo real do ERP |

### 2.2 Controladores, Serviços e Utilitários Existentes Conectados ao `DATA_SOURCE_MODE` (21 arquivos)
Todos migrados de `dbAdmin` fixo do Firebase para `activeDb as dbAdmin` via `apps/api/src/repositories/dataSourceContext.ts`:
- **14 Controladores:** `checkoutController.ts`, `customerCompletionController.ts`, `customerController.ts`, `dataController.ts`, `giftListController.ts`, `inventoryController.ts`, `orderController.ts`, `orderReviewController.ts`, `paymentController.ts`, `personalizationFileController.ts`, `productController.ts`, `productionController.ts`, `trackableLinkController.ts`, `trackingController.ts`.
- **6 Serviços:** `orderAccessService.ts`, `orderStockService.ts`, `pendingBalanceService.ts`, `pendingOwnershipVerificationService.ts`, `telegramOrderNotification.ts`, `telegramService.ts` (+ `authService.ts` via `getActiveRepositoryRegistry().auth`).
- **1 Utilitário:** `orderPaymentRules.ts`.

---

## 3. Substituição Integral das Dependências Diretas de `firebase/firestore` no Frontend

Auditoria automatizada confirma **ZERO** importações de `firebase/firestore` em `apps/site/src` e `apps/admin/src`.  
Toda comunicação foi centralizada em `packages/api-client/src/dataGatewayClient.ts` e `apps/admin/src/services/backendDataStore.ts`.

### 3.1 Os 16 Arquivos de Gravação Direta da Etapa 01B (100% Migrados para o Backend)
1. `apps/admin/src/components/ERP/AddonsManager.tsx`
2. `apps/admin/src/components/ERP/CommemorativeDatesManager.tsx`
3. `apps/admin/src/components/ERP/CouponsManager.tsx`
4. `apps/admin/src/components/ERP/CustomersManager.tsx`
5. `apps/admin/src/components/ERP/EquipmentsManager.tsx`
6. `apps/admin/src/components/ERP/FinanceManager.tsx`
7. `apps/admin/src/components/ERP/InventoryManager.tsx`
8. `apps/admin/src/components/ERP/MarketingManager.tsx`
9. `apps/admin/src/components/ERP/MediaLibraryManager.tsx`
10. `apps/admin/src/components/ERP/NotificationsManager.tsx`
11. `apps/admin/src/components/ERP/OrdersManager.tsx`
12. `apps/admin/src/components/ERP/ProductsManager.tsx`
13. `apps/admin/src/components/ERP/PromotionalCampaignsManager.tsx`
14. `apps/admin/src/components/ERP/PurchasesManager.tsx`
15. `apps/admin/src/components/ERP/SettingsManager.tsx`
16. `apps/admin/src/components/ERP/SuppliersManager.tsx`

### 3.2 Serviços e Bootstrap de Cliente Também Migrados (13 arquivos adicionais — Total: 29 arquivos)
- **Site Público (`apps/site/src/`):**
  - `services/firebaseService.ts`
  - `services/productTaxonomyService.ts`
  - `services/promotionalCampaignService.ts`
  - `services/commemorativeDateService.ts`
  - `lib/firebase.ts` (mantém exclusivamente Firebase Auth/Storage durante a transição; `getFirestore` removido)
- **Admin ERP (`apps/admin/src/`):**
  - `services/firebaseService.ts`
  - `services/productTaxonomyService.ts`
  - `services/promotionalCampaignService.ts`
  - `services/commemorativeDateService.ts`
  - `services/auditService.ts`
  - `services/backupService.ts`
  - `services/offlineSyncService.ts`
  - `lib/firebase.ts` (mantém exclusivamente Firebase Auth/Storage durante a transição; `getFirestore` removido)

---

## 4. Validação Funcional Dual-Mode (`firebase` vs `postgres`)

Executada via suite automatizada isolada (`npm run test:etapa08a` — `scripts/test-etapa-08a-dual-mode.ts`), utilizando instância Firestore em memória isolada para `DATA_SOURCE_MODE=firebase` e instância **PGlite** isolada com todas as migrações Drizzle (`drizzle/`) para `DATA_SOURCE_MODE=postgres`:

| Bloco Validado | Modo `firebase` | Modo `postgres` (88 tabelas) |
|---|---|---|
| Auditoria estática: 0 importações de `firebase/firestore` em `apps/site` e `apps/admin` | PASSOU | PASSOU |
| Guard de segurança: `DATA_SOURCE_MODE` padrão preservado como `"firebase"` | PASSOU | PASSOU |
| **[1/5] Paridade dos 10 Repositories** (empresas, mapeamentos, clientes PF/PJ multi-departamento no mesmo CNPJ, produtos/variações/kits, insumos/componentes com bloqueio de ciclo, movimentações, equipamentos, compras, pedidos com unidades/personalizações, perdas/retrabalho idempotentes, financeiro + conciliação MP, Telegram e Auth) | PASSOU | PASSOU |
| **[2/5] Site Público** (catálogo sanitizado sem vazamento de `estimatedCost`/`manufacturingCost`/`mercadopago_token`, categorias, adicionais, cupons, prêmios, feedbacks, sugestões e funil de checkout) | PASSOU | PASSOU |
| **[3/5] Portal do Cliente** (cadastro, `/api/customer/me`, favoritos, carrinho, memórias próprias e bloqueio `403` entre clientes diferentes) | PASSOU | PASSOU |
| **[4/5] Fluxos de Pedido e Links Compartilhados** (lista de presentes pública/admin, criação de pedido admin, reagendamento de entrega, checklist de unidade individual, geração e consulta pública de link de rastreamento, geração e consulta pública de aprovação de arte) | PASSOU | PASSOU |
| **[5/5] Admin ERP & Blindagem** (cadastro e listagem de estoque/insumos, links rastreáveis, commit atômico multi-coleção, bloqueio RBAC `403` para `ATENDIMENTO` em `finance`, controle de concorrência otimista `409 CONCURRENCY_CONFLICT`, emissão de eventos realtime e **invariante exata de 88 tabelas** em PostgreSQL) | PASSOU | PASSOU |

---

## 5. Pendências e Pré-Requisitos para Virada Definitiva (Próximas Etapas)

1. **Preservação do ambiente publicado:** `DATA_SOURCE_MODE` permanece `"firebase"` em produção até a conclusão dos ensaios de homologação (Etapa 08B / Etapa 09).
2. **Carga final em homologação Supabase:** Executar o pipeline da Etapa 07A (`migrate:pg`) e Etapa 07B (`migrate:storage`) sobre snapshot recente no ambiente isolado Supabase e confirmar 100% de conciliação antes de habilitar `DATA_SOURCE_MODE=postgres` em staging.
3. **Virada de Autenticação e Storage (Etapas finais):** Concluir a transição do provedor de sessão cliente/admin para Supabase Auth (`AUTH_PROVIDER=supabase`) e URLs públicas/assinadas do Supabase Storage (`STORAGE_PROVIDER=supabase`) mantendo o fallback controlado durante a janela de cutover.
4. **Checklist de validação manual assistida em staging:** Exercitar o Estúdio de Mockup, checkout completo com Mercado Pago sandbox, webhooks e PWA/cofre offline com `DATA_SOURCE_MODE=postgres` apontando para o banco Supabase de homologação antes da autorização final de virada em produção.
