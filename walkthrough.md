# Walkthrough — Auditoria Completa (Madrinha dos Personalizados)

# Security Summary

Durante a auditoria operacional e de segurança, foram corrigidos os seguintes pontos:

1. **Autenticação obrigatória nas rotas administrativas da API** (`server.ts`, `src/server/routes/api.ts`, `src/utils/adminAuthHeader.ts`):
   - Rotas de pedidos (`GET /api/orders`, `POST /api/orders/:id/update`), clientes (`GET /api/data/customer-by-cpf`, `POST /api/data/sync-customer`), produtos (`/api/products*`), estoque (`/api/inventory/*`), produção (`/api/production/*`) e envio de notificações (`POST /api/telegram/send`) passaram a exigir token de administrador verificado (`Authorization: Bearer`).
   - O cliente administrativo envia automaticamente o Firebase ID token atualizado (com fallback em memória apenas durante sessão local de desenvolvimento), nunca salvando tokens sensíveis em `localStorage`.

2. **Eliminação de segredos fixos e exposição de chave no bundle** (`vite.config.ts`, `src/server/middleware/adminSession.ts`, `src/server/controllers/trackableLinkController.ts`):
   - Removida a injeção de `process.env.GEMINI_API_KEY` no bundle do navegador.
   - Segredos ausentes de sessão e hash de links agora geram fallback aleatório seguro em memória com aviso no log (em produção, configure `ADMIN_SESSION_SECRET` e `LINK_HASH_SECRET` na Vercel).

3. **Proteção de dados pessoais em rotas públicas** (`src/server/controllers/orderController.ts`):
   - `GET /api/orders/:id` só devolve o pedido completo para administradores autenticados; requisições públicas recebem apenas campos não sensíveis necessários para retomar o checkout (sem CPF, telefone, e-mail, endereço ou custos internos).
   - `POST /api/orders/:id/version` valida existência do pedido, autor permitido e limite de tamanho do comentário, removendo blobs arbitrários enviados pelo cliente.

4. **Bloqueio de falsificação de ambiente local de teste** (`src/server/middleware/tempAdminTestAccess.ts`):
   - A ponte local de desenvolvimento ignora `x-forwarded-host` falsificável e rejeita conexões não-loopback e origens externas.

5. **Endurecimento das regras do Firebase** (`firestore.rules` — **implantado**, `storage.rules` — **pronto para deploy manual**):
   - `isSuperAdmin()` agora exige `email_verified == true`.
   - Coleções `telegram_logs`, `insumos`, `insumo_movements` e `finance` restritas exclusivamente à equipe autorizada (`isStaff()`).
   - Corrigida regra de listagem em `orders` removendo expressão inválida (`request.query.filters`).
   - `storage.rules` agora limita uploads a `< 20 MB` e tipos `image/*` ou `application/pdf` para administradores verificados.

6. **Estabilidade operacional e custo de banco**:
   - Adicionado `limit(...)` em listeners anteriormente ilimitados (`subscribeToFinance`, `OrderControlCenterTab`, `ComponentsTab`, `PurchasesTab`).
   - Corrigida recarga do `Checklist Today` (`DashboardTab`) quando o login hidrata após montagem da tela.
   - Eliminadas chamadas duplicadas de início de produção por item (`AdminDashboard`).
   - Fila de impressão térmica 58mm agora é persistida localmente e recuperada após recarregamento ou reconexão, marcando o pedido como impresso apenas ao fechar o cupom e mantendo o pedido de teste na regra de pagamento 100%.

7. **Observação sobre dependências**:
   - `npm audit --omit=dev --audit-level=high` reportou avisos transitivos em `@grpc/grpc-js` (via `firebase`, exigindo atualização major para `firebase@13.5.1`) e `esbuild` (ferramenta de desenvolvimento via `drizzle-kit`). Não foi feita atualização forçada para evitar quebras; planejar upgrade controlado em janela dedicada.

## PoC Verification

Testes automatizados executados via `npx tsx` sobre os módulos reais do projeto (sem dados reais nem simulação de pagamentos):

- **Assinatura e rejeição de tokens administrativos (`adminSession`)**: token válido verificado (`sub` e `role`), token adulterado/malformado rejeitado e e-mail não autorizado bloqueado (`PASS`).
- **Proteção contra falsificação do acesso local de teste (`isLocalDevTestEnvironment`)**: requisições com socket remoto e cabeçalhos `Host`/`x-forwarded-host` falsificados ou `Origin` externo foram rejeitadas (`PASS`).
- **Taxa de retirada (`pickupScheduling`)**: segunda-feira (`R$ 0,00`), domingo (`R$ 10,00`), Natal (`R$ 10,00`) e feriado em fim de semana (`R$ 10,00`, cobrado apenas uma vez) (`PASS`).
- **Acompanhamento público (`orderTracking`)**: validação de formato `MD` + 7 dígitos, rejeição de tokens curtos e cálculo de percentual de progresso (`38%` para `production`) (`PASS`).
- **Fila térmica 58mm (`thermalPrint`)**: pedido de exemplo sem sinal (`paymentModality: 'full'`, `hasSignal: false`, `signalValue: 0`), recuperação apenas de pedidos recentes ativos e deduplicação após impressão (`PASS`).
- **Validação de pagamento Mercado Pago (`validateMercadoPagoPaymentMatch`)**: aprovação válida aceita; divergência de valor, moeda diferente de `BRL`, referência errada e status `pending` rejeitados (`PASS`).
- **Compilação e checagem de tipos**: `compile_applet` (`Build succeeded`) e `lint_applet` (`tsc --noEmit` sem erros) (`PASS`).
- **Regras Firestore**: `deploy_firebase` concluído com sucesso (`Firestore rules deploy completed`).

### Pendências de teste em ambiente real / domínio oficial
- Login Google via popup e verificação de permissões no domínio oficial Vercel.
- Upload e carregamento de imagens reais do Firebase Storage após deploy manual de `storage.rules` (`firebase deploy --only storage`).
- Pagamento real (ou sandbox) Mercado Pago ponta a ponta e recebimento de webhook.
- Impressão física em impressora térmica 58mm e conferência visual responsiva (`1920×1080`, `1300×768`, `768px`, `390×844`).
- Nota legada: `OrderApprovalPage` e `TrackingView` ainda executam consulta direta em `orders` por código; o fluxo oficial de rastreio público já utiliza `/acompanhar/:code?t=<token>` via Admin SDK.
