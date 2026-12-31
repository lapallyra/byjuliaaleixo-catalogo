# Etapa 07A — Migração Firestore → PostgreSQL (LA PALLYRA)

## Visão Geral
O mecanismo da Etapa 07A lê exclusivamente backups íntegros gerados pelos scripts da Etapa 02 (`manifest.json` validado via `verifyBackupDirectory`) e os importa de forma **transacional, versionada (`07a-v1`), incremental, retomável e idempotente** nas **88 tabelas PostgreSQL** das Etapas 04 e 05, mantendo `DATA_SOURCE_MODE=firebase` ativo em produção.

## Diferença Entre os Três Níveis de Migração

| Nível | Origem dos Dados | Destino PostgreSQL | Estado do Firebase | Quando Executar |
| :--- | :--- | :--- | :--- | :--- |
| **1. Migração Sintética** | Dataset sintético completo (`53` coleções raiz + `3` subcoleções + `auth/users` + `storage/metadata` + casos de borda) | Instância local isolada (`PGlite`) | 100% intocado (`DATA_SOURCE_MODE=firebase`) | Em desenvolvimento/CI via `npm run migrate:pg:test` e `npm run migrate:pg:synthetic` |
| **2. Migração Real em Staging** | Backup real exportado e verificado pela Etapa 02 (`npm run backup:export` + `npm run backup:verify`) | Banco PostgreSQL/Supabase **isolado de staging** (`STAGING_DATABASE_URL` ou `DATABASE_URL` com TLS/SSL validado) | 100% intocado e ativo como fonte oficial | Somente após autorização explícita, passando `--confirm-staging` |
| **3. Migração Definitiva (Cutover)** | Backup integral + backup incremental delta da janela de congelamento | Banco PostgreSQL/Supabase de produção | Substituído apenas após conferência 100% aprovada e virada planejada de `DATA_SOURCE_MODE` | **Fora do escopo da Etapa 07A** (bloqueado por trava de segurança na CLI) |

## Scripts Principais

- **Suite automatizada (sintética, replay idempotente, interrupção + retomada, incremental delta e travas staging):**
  ```bash
  npm run migrate:pg:test
  ```
- **Execução experimental sintética avulsa:**
  ```bash
  npm run migrate:pg:synthetic
  ```
- **Simulação (`--dry-run`) em staging sem escrita:**
  ```bash
  STAGING_DATABASE_URL="postgresql://..." npm run migrate:pg:staging -- \
    --backup /caminho/seguro/backup-real-etapa02 \
    --report-dir /caminho/seguro/relatorios-07a \
    --dry-run
  ```
- **Execução real em staging isolado (somente após autorização e backup verificado):**
  ```bash
  STAGING_DATABASE_URL="postgresql://..." npm run migrate:pg:staging -- \
    --backup /caminho/seguro/backup-real-etapa02 \
    --report-dir /caminho/seguro/relatorios-07a \
    --confirm-staging
  ```
- **Retomada após interrupção (`--resume`) ou atualização incremental (`--since`):**
  ```bash
  STAGING_DATABASE_URL="postgresql://..." npm run migrate:pg:staging -- \
    --backup /caminho/seguro/backup-real-etapa02 \
    --report-dir /caminho/seguro/relatorios-07a \
    --resume \
    --confirm-staging
  ```

## Artefatos Gerados em `--report-dir` (Permissão Privada `0600`)
- `migration-checkpoint.json`: estado versionado e retomável por fonte comitada.
- `migration-report.json`: estatísticas completas das 58 fontes (53 coleções raiz + 3 subcoleções + `auth/users` + `storage/metadata`).
- `inconsistency-report.json`: conferência de documentos incompletos, órfãos, inválidos ou normalizados, preservando integralmente o documento original.
- `reconciliation-report.json`: conferência origem vs destino por coleção, consolidações `N:1`, desmembramentos `1:N`, somas financeiras exatas em centavos (`BigInt`), estoque, contadores SKU e integridade relacional SQL.
