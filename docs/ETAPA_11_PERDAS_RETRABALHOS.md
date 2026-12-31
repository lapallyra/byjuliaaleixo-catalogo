# ETAPA 11 | CONTROLE DE PERDAS E RETRABALHOS

## Objetivo
Implementar o registro completo de perdas e retrabalhos vinculado aos pedidos, reutilizando a estrutura `production_losses_reworks` já preparada e os módulos existentes de Pedidos, Produção, Estoque e Equipamentos, mantendo `DATA_SOURCE_MODE=firebase` e a identidade visual oficial (`#FAF8F5`, `#FCF9F3`/`#F3ECDF`, `#0F2C59`, `#D4AF37`, `#A88334`, `#1B2537`).

## Arquivos Criados e Alterados
- `packages/domain-rules/src/productionLosses.ts` *(novo)* e `packages/domain-rules/src/index.ts` — os 7 tipos de perda (`material_loss`, `component_loss`, `additional_time`, `equipment_usage`, `rework`, `machine_damage`, `other_cost`), conversões de unidades (`pct ↔ folha`, `cm/mm ↔ m`, `ml ↔ l`, `g ↔ kg`, `horas ↔ minutos`), recuperação automática de custo unitário cadastrado, metadados compatíveis sem alteração de schema, resumo líquido e proteção contra dupla contabilização.
- `apps/api/src/services/productionLossService.ts` *(novo)* — serviço transacional dual-mode (Firebase + PostgreSQL) com idempotência por chave, baixa única de estoque, vínculo a movimentações já existentes, histórico corretivo de manutenção em equipamentos danificados (separando `reparo`, `utilizacao` e `baixa_patrimonial`), recálculo de `order_cost_snapshots` e estorno compensatório rastreável (sem exclusão histórica).
- `apps/api/src/controllers/productionController.ts` e `apps/api/src/routes/api.ts` — rotas protegidas por `requireAdminAuth` e `requirePermission("losses_reworks", ...)`: `GET /api/production/losses`, `POST /api/production/losses` e `POST /api/production/losses/:id/reverse`.
- `apps/admin/src/services/productionService.ts` — funções cliente autenticadas `listProductionLossesAPI`, `registerProductionLossesAPI` e `reverseProductionLossAPI`.
- `apps/admin/src/components/Admin/OrderLossesPanel.tsx` *(novo)* — formulário com os 7 tipos, inclusão em lista editável (`Item | Quantidade | Unidade | Custo unitário | Total | Motivo | Ações`), atualização de total em tempo real, múltiplos registros em datas diferentes, vínculo por produto/unidade, histórico e modal de estorno compensatório.
- `apps/admin/src/components/Admin/OrderDetailsView.tsx` e `apps/admin/src/components/Admin/InventoryTab.tsx` — botão **Registrar perda** nos detalhes do pedido e no drawer da Produção, integrando o `OrderLossesPanel`.
- `scripts/test-etapa-11-losses-reworks.ts` *(novo)* e `package.json` — bateria automatizada dual-mode (`test:etapa11`) validando o cenário obrigatório de 12 agendas.

## Validações Implementadas
- Cenário obrigatório de 12 agendas com perdas simultâneas: 2 pacotes de folhas adesivas (`100 folha`), BOPP (`150 cm → 1,5 m`), tinta (`30 ml → 0,03 L`), tempo adicional (`1,5 h → 90 min`) e falha na plastificadora (`reparo`, status `em_manutencao` + manutenção corretiva).
- Prevenção de dupla contabilização (idempotência + vínculo a movimentação já baixada).
- Estorno compensatório preservando histórico e devolvendo estoque uma única vez.
- Preservação integral de preços contratados, pagamentos e totais do pedido.
- RBAC validado (`ADMINISTRADOR`, `PRODUCAO`, `FINANCEIRO`, `ATENDIMENTO`).
