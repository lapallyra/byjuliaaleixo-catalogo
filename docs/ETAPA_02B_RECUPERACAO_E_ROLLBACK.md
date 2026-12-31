# ETAPA 02B — Validação de Recuperação, Conciliação e Plano de Rollback | LA PALLYRA 2027

> **Trava obrigatória:** `scripts/backup/restore-isolated.ts` bloqueia tecnicamente qualquer tentativa de restauração apontando para o projeto oficial `gen-lang-client-0841512066`, banco `ai-studio-c4cc2b71-da7b-4f2b-a88e-7badffe10d83` ou bucket `gen-lang-client-0841512066.firebasestorage.app`.

---

## 1. Procedimento Reproduzível de Recuperação Isolada

1. **Validar integridade do backup de origem:**
   ```bash
   npm run backup:verify -- /caminho/privado/lapallyra-backup-base
   ```
2. **Restaurar e validar em diretório isolado local** (preserva tipos Firestore, IDs originais, `parentPath`, departamentos PJ, registros financeiros, subcoleções, objetos binários do Storage/PNG, metadados Auth e arquivos de regras/índices):
   ```bash
   npm run backup:restore:verify -- --backup /caminho/privado/lapallyra-backup-base --target-dir /caminho/privado/restore-teste
   ```
   Confirme `"passed": true` em `restore-validation-report.json`.
3. **Promoção opcional para projeto Firebase isolado / Emulator (nunca produção):**
   - Exige projeto/DB/bucket distintos dos oficiais e confirmação explícita `--confirm-isolated-restore`.
   - Regras e índices (`config/firestore.rules`, `config/storage.rules`, `config/firestore.indexes.json`) devem ser aplicados no ambiente isolado somente após validação do checksum SHA-256.

---

## 2. Conciliação Completa (Origem ↔ Backup ↔ Delta)

Antes do cutover final, compare o backup base contra o snapshot atualizado de chaves/arquivos:

```bash
npm run backup:reconcile -- \
  --baseline /caminho/privado/lapallyra-backup-base \
  --compare /caminho/privado/lapallyra-backup-pre-cutover \
  --cutoff <referenceTimestampUtc-do-backup-base>
```

O relatório (`reconciliation-report.json`, livre de PII) verifica:
- **Registros sem data de atualização:** contabilizados em `missingTimestampDocs` e preservados de forma conservadora.
- **Exclusões após a primeira exportação:** detectadas em `deletedDocPaths` quando usado snapshot completo de chaves (em modo `--delta-only`, o relatório alerta explicitamente que exclusões exigem checagem de chaves).
- **Alterações de arquivos no Storage:** comparadas por `sha256`, `sizeBytes` e `contentType` (`storageModifiedNames`, `storageDeletedNames`).
- **Movimentações / re-vínculos:** mudanças em `customerId`, `companyId`, `company`, `department` ou `parentPath` (`movedOrRelinkedDetails`).
- **Pedidos e pagamentos criados pós-corte:** destacados em `postCutoffNewPaths` para garantir preservação durante eventual rollback.

---

## 3. Plano de Rollback (Retorno Seguro à Infraestrutura Original)

### Pontos de Controle
| Marco | Ação Obrigatória |
| :--- | :--- |
| **T-24h** | Backup base executado e validado (`backup:verify` + `backup:restore:verify`). |
| **T-1h** | Janela de congelamento administrativo (avisar equipe; pausar criação de SKUs/alterações em catálogo). |
| **Cutover** | Snapshot incremental final + conciliação completa (`backup:reconcile`). Registrar `cutoffUtc`. |
| **T+1h** | Validação de fumaça: site público, login, criação de pedido teste, geração PIX, webhook Mercado Pago e Telegram. |
| **T+24h** | Conferência financeira (`payment_settlements`, `payment_reconciliation_pending`) e integridade de estoque. |

### Critérios de Interrupção (Abortar / Acionar Rollback)
Acione rollback imediatamente se ocorrer qualquer um dos eventos abaixo:
- Perda ou divergência em registros financeiros, `payment_settlements` ou saldos de pedidos.
- Quebra de vínculo entre pedidos, clientes PJ (departamentos compartilhando CNPJ) ou subcoleções (`orders/versions`).
- Indisponibilidade de checkout, geração de PIX ou validação de webhook Mercado Pago > 15 minutos.
- Falha de isolamento de permissões (exposição de dados privados ou bloqueio de login administrativo).
- Corrupção de arquivos privados (`sales_personalization/private/*`) ou perda de transparência PNG em artes ativas.

### Sequência de Retorno Seguro (Zero Perda de Pedidos na Transição)
1. **Ativar modo manutenção breve** (bloqueando novos checkouts no ambiente de destino durante o retorno).
2. **Exportar registros pós-corte do novo ambiente** (pedidos, `payment_settlements`, `payment_reconciliation_pending`, `finance`, `insumo_movements`, `componente_movements`, novos clientes e arquivos enviados após `cutoffUtc`).
3. **Executar conciliação reversa** (`backup:reconcile --cutoff <cutoffUtc>`) e revisar `postCutoffNewPaths`.
4. **Reaplicar os registros pós-corte no Firebase original** de forma idempotente (respeitando `mp_${paymentId}`, `idempotencyKeyHash` e códigos `MD`), sem sobrescrever documentos históricos.
5. **Reverter DNS / apontamentos Vercel** (`www.byjuliaaleixo.online` e `admin.byjuliaaleixo.online`) para o deploy Firebase original preservado.
6. **Revalidar** webhooks Mercado Pago (confirmar nenhum evento perdido durante a janela), Telegram, login Admin e site público.
7. **Manter o ambiente alternativo congelado** até encerramento da análise pós-incidente.

---

## 4. Distinção Obrigatória de Status
- **Recuperação Simulada:** **VALIDADA** com dados sintéticos em diretório temporário isolado (`npm run backup:test:recovery`).
- **Recuperação Real Validada:** **PENDENTE** — condicionada à execução do backup real de produção em ambiente autorizado (credenciais IAM somente-leitura) e confirmação do destino privado criptografado.
