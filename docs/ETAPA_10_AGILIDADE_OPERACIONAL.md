# ETAPA 10 | AGILIDADE OPERACIONAL

## Objetivo
Reduzir o tempo de cadastro, edição, consulta e produção de pedidos na **LA PALLYRA**, utilizando exclusivamente os módulos existentes e preservando a identidade visual oficial (`#FAF8F5`, `#FCF9F3`/`#F3ECDF`, `#0F2C59`, `#D4AF37`, `#A88334`, `#1B2537`) e `DATA_SOURCE_MODE=firebase`.

## Arquivos Criados e Alterados
- `packages/domain-rules/src/orderAgility.ts` *(novo)* — helpers de domínio para detecção de ativos pessoais, duplicação segura de pedidos e itens, geração de previsão padrão de **+15 dias corridos**, modelos reutilizáveis (`OrderTemplate`) e consolidação da Ficha de Produção.
- `packages/domain-rules/src/index.ts` — exportação de `orderAgility`.
- `apps/admin/src/components/Admin/OrdersTab.tsx` — fluxo **Duplicar como rascunho** abrindo o `OrderWizardModal` com confirmação explícita para nomes/arquivos individuais (sem gravar prematuramente), assinatura de adicionais vigentes, cópia rápida do link de acompanhamento e ações rápidas controladas por RBAC.
- `apps/admin/src/components/Admin/OrderCard.tsx` — ação **Duplicar como rascunho**, **Consultar produção**, **Copiar link de acompanhamento** e visibilidade condicionada às permissões do usuário (`useAuth().can`).
- `apps/admin/src/components/Admin/OrderDetailsView.tsx` — ações rápidas no cabeçalho e menu condicionadas às permissões (`orders`, `finance`, `production`).
- `apps/admin/src/components/Admin/OrderWizardModal.tsx` — hidratação de rascunho duplicado (`status: "quote"`, data de hoje, entrega +15 dias corridos), banner comparativo de preços históricos × vigentes, modelos reutilizáveis salvos em `localStorage`, edição rápida de quantidades (`12`, `24`, `50`) e botão **Duplicar item** com confirmação de dados pessoais.
- `apps/admin/src/components/Admin/OrderProductionSheet.tsx` — painel **Resumo Consolidado de Produção** (itens/unidades, progresso do checklist individual sincronizado, arquivos compartilhados/individuais, adicionais com `X/Y un.` e alertas de pendências) e miniaturas `.admin-checkerboard-bg` para imagens transparentes na matriz de personalizações.
- `scripts/test-etapa-10-operational-agility.ts` *(novo)* — bateria automatizada dual-mode (`firebase` e `postgres` via PGlite real).
- `package.json` — registro do script `test:etapa10`.

## Validações Implementadas
1. **Duplicação de pedidos**: preserva pedido original 100% imutável; zera pagamentos, estoque, tokens, MP IDs, histórico de reagendamento e checklist; aplica +15 dias corridos; exibe divergência de preços vigentes antes de salvar; separa corretamente departamentos PJ com CNPJ compartilhado.
2. **Agilidade no formulário**: duplicação de item com IDs independentes, edição rápida de quantidades, aplicação em lote na matriz multi-personalização e modelos reutilizáveis sem retenção de nomes ou arquivos individuais.
3. **Ações rápidas com RBAC**: permissões conferidas para `ADMINISTRADOR`, `ATENDIMENTO`, `PRODUCAO` e `FINANCEIRO`.
4. **Ficha de produção**: consolidação de produtos, adicionais, arquivos e pendências sincronizada com o checklist individual por unidade (`OrderUnitChecklist`).
5. **Dual-mode**: execução validada tanto em simulação Firebase quanto em PostgreSQL real (PGlite com migrations `./drizzle`).
