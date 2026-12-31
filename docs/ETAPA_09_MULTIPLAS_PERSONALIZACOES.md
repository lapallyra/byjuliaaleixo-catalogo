# ETAPA 09 — Múltiplas Personalizações por Unidade

## Objetivo
Aprimorar os formulários de pedidos existentes (`OrderWizardModal.tsx` e `OrderFormModal.tsx`) para permitir múltiplas personalizações e adicionais simultâneos no mesmo produto, utilizando a estrutura relacional já criada (`order_items`, `order_item_units`, `order_item_personalizations` e `order_personalization_unit_links`), com compatibilidade integral com pedidos históricos e com o ambiente publicado (`DATA_SOURCE_MODE=firebase`).

## Arquivos Criados / Alterados
- `packages/contracts/src/types.ts`: adicionados `PersonalizationApplicationMode`, `PersonalizationChargeMode`, `PersonalizationFieldType`, `OrderItemUnitEntry`, `OrderItemPersonalizationEntryValue` e `OrderItemPersonalizationDef`; estendidos `CartItem` (`personalizationUnits`, `multiPersonalizations`) e `SelectedOrderAddon` (`applicationMode`, `appliedUnitIds`, `appliedUnitCount`).
- `packages/domain-rules/src/multiPersonalization.ts` (novo): helpers compartilhados para IDs únicos por unidade, colagem de listas preservando nomes repetidos, aplicação em lote, contadores de preenchimento e pendências, cálculo de cobrança (`included` / `per_unit` / `per_item`), sincronização com `selectedAddons`, mapeamento relacional e resumo para documentos.
- `packages/domain-rules/src/index.ts`: exportação de `multiPersonalization.js`.
- `packages/domain-rules/src/addons.ts`: suporte opcional a `appliedUnitCount`, `appliedUnitIds` e `applicationMode` no cálculo de valores, normalização e baixa de estoque (mantendo comportamento legado quando ausentes).
- `packages/domain-rules/src/unitChecklist.ts`: extração de unidades do checklist individual a partir da matriz multi-personalização com IDs determinísticos (`mp_<itemKey>_<unitId>`), preservando nomes repetidos, cor, modelo e variação.
- `packages/domain-rules/src/orderDocumentUtils.ts`: inclusão das linhas de `formatMultiPersonalizationLines(item)` em `collectItemCustomizationLines` (utilizado no Orçamento A4 e Cupom Térmico 58 mm) e indicação de aplicação parcial (`X/Y un.`) nos adicionais.
- `apps/api/src/repositories/postgres/PostgresRelationalStore.ts`: `syncOrderRelationalChildren` sincroniza atomicamente `order_items`, `order_item_units`, `order_item_personalizations` e `order_personalization_unit_links` ao criar/editar pedidos no modo PostgreSQL.
- `apps/admin/src/components/Admin/MultiPersonalizationMatrixEditor.tsx` (novo): tabela compacta e dinâmica reutilizável com seleção de grupos, colagem de listas, upload seguro com preservação de transparência PNG (fundo quadriculado `.admin-checkerboard-bg`), contadores de preenchimento, alertas de pendência e confirmação (`appConfirm`) antes de remover unidades ou colunas preenchidas.
- `apps/admin/src/components/Admin/OrderWizardModal.tsx`: integração da matriz no formulário de Novo Pedido, guarda de confirmação ao reduzir quantidade de unidades preenchidas, recálculo automático de adicionais/totais e persistência completa.
- `apps/admin/src/components/Admin/OrderFormModal.tsx`: integração da matriz na edição/reabertura de pedidos existentes com sincronização de adicionais e totais.
- `apps/admin/src/components/Admin/OrderDetailsView.tsx`: visualização compacta da matriz de personalizações (com miniaturas quadriculadas para PNGs transparentes) e contagem parcial nos adicionais.
- `apps/admin/src/components/Admin/OrderProductionSheet.tsx`: matriz unidade a unidade para produção.
- `scripts/test-etapa-09-multi-personalization.ts` (novo) e `package.json` (`test:etapa09`): suíte automatizada dual-mode.

## Recursos Implementados
1. **Modos independentes combináveis no mesmo produto**: `all_units` (todas as unidades / `collective`), `selected_units` (unidades selecionadas / `selected_units`) e `individual` (individual por unidade / `individual`).
2. **Tabela dinâmica compacta por unidade**: colunas dinâmicas, identificação única `#1..#N`, preservação de nomes repetidos, variações, cores e modelos, colagem de lista de nomes, seleção de grupos (todas/limpar/inverter), aplicação em lote e upload individual/compartilhado reutilizando o pipeline seguro da Etapa 08C (limite de 5 MB, canal alfa preservado).
3. **Contadores e alertas**: progresso por coluna e geral (`preenchidos/esperados`), destaque visual para células e colunas pendentes e confirmação antes de excluir unidades ou colunas com dados.
4. **Regras de cobrança e estoque exatos**:
   - `Inclusa`: R$ 0,00 adicional.
   - `Por unidade`: valor × unidades efetivamente aplicadas (ex.: 5/12 un. cobra e baixa 5).
   - `Fixo por item`: 1× quando ≥ 1 unidade aplicada (0 se nenhuma).
5. **Integração operacional completa**: sincronizado com ficha técnica/produção, checklist individual, estoque, Orçamento A4, Cupom Térmico 58 mm, detalhes do pedido e tabelas relacionais PostgreSQL.

## Evidências de Testes (`npm run test:etapa09`)
- Cenário 1 — 12 agendas (nome individual com 3 ocorrências repetidas de "Ana Paula", mascote individual com 12 arquivos, logomarca compartilhada nas 12 e BOPP Glitter R$ 4,50 × 12 = R$ 54,00): total R$ 474,00, checklist com 12 IDs independentes, estoque BOPP = 12 un., resumo presente nos documentos. **OK**.
- Cenário 2 — Combinações mistas com sobreposição (Elástico Dourado em #1–#5 `per_unit` = R$ 15,00 / baixa 5; Tassel em #4–#8 `per_unit` = R$ 30,00 / baixa 5; Ajuste de arte em #9–#12 `per_item` = R$ 15,00 / serviço sem baixa): adicionais R$ 114,00, total R$ 534,00. **OK**.
- Alerta de personalização incompleta (faltando 1 nome): `isComplete = false`, coluna sinalizada corretamente. **OK**.
- Compatibilidade legada (`personalizationList` + `selectedAddons` sem `appliedUnitCount`): totais e checklist idênticos. **OK**.
- Persistência PostgreSQL real (PGlite): criação gravou `1 order_item`, `12 order_item_units`, `7 order_item_personalizations` (`individual`, `collective`, `selected_units`) e `62 order_personalization_unit_links`; edição (BOPP alterado para 6 unidades) recalculou total para R$ 507,00 e atualizou atomicamente para `56` vínculos. **OK**.
- Compatibilidade Firebase (documento plano + reabertura + checklist): **OK**.
