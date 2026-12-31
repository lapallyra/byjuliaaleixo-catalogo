# ETAPA 07B — Migração Firebase Storage → Supabase Storage (LA PALLYRA)

## 1. Objetivo e Premissas de Segurança

Este documento consolida o mecanismo definitivo de migração integral, retomável, incremental, idempotente e byte a byte dos arquivos da **LA PALLYRA** do **Firebase Storage** (`madrinha-personalizados.firebasestorage.app`) para os 4 buckets oficiais do **Supabase Storage**, utilizando os backups validados da **Etapa 02**, as políticas de segurança da **Etapa 05B/05C** e o mapeamento PostgreSQL das **88 tabelas da Etapa 07A**.

- **Preservação do ambiente ativo**: O Firebase Storage em produção e o runtime ativo (`DATA_SOURCE_MODE=firebase`) permanecem **100% intactos** (somente leitura durante o backup da Etapa 02; zero escrita ou remoção no Firebase).
- **Invariante das 88 tabelas PostgreSQL**: Nenhum schema paralelo ou 89ª tabela é criado; todo o rastreamento de objetos migrados é persistido em `legacy_firebase_mappings` (`firebase_collection = 'storage/objects'`, `postgres_table = 'supabase_storage'`).
- **Zero reprocessamento de mídia**: Nenhum arquivo é recomprimido, redimensionado ou convertido; os bytes originais são transferidos literalmente e conferidos por readback SHA-256 pós-upload.

---

## 2. Matriz Oficial de Classificação nos 4 Buckets Supabase

| Bucket Supabase | Visibilidade | Prefixos Firebase de Origem | Prefixo Canônico no Destino | MIMEs Permitidos |
|---|---|---|---|---|
| `public-catalog` | Público (`publicRead: true`) | `products/*`, `produtos/{guennita,mimada,pallyra,madrinha,tuttymimo,lapallyra}/*`, `variations/*`, `kits/*`, `addons/*`, `collections/*` | `products/`, `products/legacy/<marca>/`, `variations/`, `kits/`, `addons/`, `collections/` | `image/png`, `image/jpeg`, `image/webp` |
| `public-media` | Público (`publicRead: true`) | `banners/*`, `campaigns/*`, `promotional_campaigns/*`, `datas_comemorativas/*`, `sobrenos/*`, `branding/*`, `media_center/*`, `reviews/*`, `institutional/*`, `catalogos/*` | `banners/`, `campaigns/`, `commemorative/`, `branding/`, `media-center/`, `reviews/`, `institutional/` | `image/png`, `image/jpeg`, `image/webp` (`application/pdf` exclusivamente sob `institutional/`) |
| `private-personalization` | Privado (`publicRead: false`, Signed URL obrigatória) | `sales_personalization/*`, arquivos `pf_*`, `orders/*` (imagens), `art-approvals/*`, `sessions/*`, `customers/*` | `orders/<orderId>/`, `orders/legacy-personalization/`, `art-approvals/`, `sessions/`, `customers/<uid>/` | `image/png`, `image/jpeg`, `image/webp` |
| `private-documents` | Privado (`publicRead: false`, Signed URL obrigatória) | `receipts/*`, `comprovantes/*`, `order_pdfs/*`, `orcamentos/*`, `orders/*` (PDF), `fiscal/*`, `pix/*`, `b2b/*`, `documents/*`, `private/*`, `backups/*` | `receipts/`, `orders/`, `fiscal/`, `pix/`, `b2b/`, `backups/` | `application/pdf`, `image/png`, `image/jpeg`, `image/webp` |

### Regras Especiais de Proteção e Normalização
1. **Arquivos sem extensão legados** (ex.: `pix/1779211108135`): o formato real é determinado por *magic bytes* (`inspectBinaryMagicBytes`) e a extensão correspondente é aplicada ao objeto canônico (`pix/1779211108135.png`), mantendo o vínculo 1:1 com o caminho legado em `legacy_firebase_mappings`.
2. **Sanitização segura de caminhos**: acentos, espaços e caracteres inválidos são normalizados para `/^[a-zA-Z0-9._-]+$/` com sufixo hash determinístico curto quando o segmento muda, evitando colisões e *path traversal*.
3. **Fail-closed**: qualquer arquivo desconhecido marcado como privado, PDF ou com prefixo `pf_` é encaminhado para bucket privado (`private-personalization` ou `private-documents`), nunca para bucket público.

---

## 3. Integridade Binária, Transparência e Quarentena

- **Transparência PNG/WebP**: `inspectBinaryMagicBytes` valida `IHDR` (RGBA `colorType = 6`, grayscale+alpha `colorType = 4`), chunk `tRNS` em PNGs indexados (`colorType = 3`) e flag alfa `VP8X`/`VP8L` em WebP. Dimensões reais (`width x height`) e `preserves_alpha` são propagados para `media_files` e `personalization_files`.
- **Verificação dupla de checksum**:
  1. Antes do envio: SHA-256 e tamanho em bytes do arquivo no backup são confrontados com `storage/metadata.ndjson`.
  2. Após o envio: readback dos bytes gravados no destino para garantir igualdade SHA-256 byte a byte antes de avançar o checkpoint.
- **Quarentena privada (`0o600`)**: arquivos ausentes (`missing_source_file`), corrompidos (`checksum_mismatch` / `size_mismatch`), SVG/HTML disfarçados (`disallowed_mime`), executáveis (`invalid_magic_bytes`) ou acima do limite (`file_too_large`) não são enviados e ficam registrados em `storage-divergence-report.json` (`0o600`) com todos os metadados originais preservados.

---

## 4. Atualização de Referências PostgreSQL e Compatibilidade de URLs

- **Tabelas atualizadas transacionalmente** (`scripts/storage-migration/reference-updater.ts`):
  `media_files`, `personalization_files`, `order_item_personalizations`, `products`, `product_variation_options`, `addons`, `product_collections`, `campaigns`, `promotional_campaigns`, `commemorative_dates`, `gift_lists`, `gift_list_items`, `customers`, `institutional_settings` e `legacy_firebase_mappings`.
- **Proteção rigorosa de buckets privados**:
  - Referências privadas nunca recebem URL pública nas colunas do banco; `order_item_personalizations.file_url_snapshot` armazena a URI canônica `supabase://private-personalization/...` preservando intacta a FK `file_id -> personalization_files.id`.
  - O serviço `apps/api/src/services/storageMigrationCompatService.ts` resolve URLs legadas (`firebasestorage.googleapis.com`, `storage.googleapis.com`, `gs://`) e URIs `supabase://`:
    - Para buckets públicos: retorna a URL pública definitiva no Supabase Storage.
    - Para buckets privados: valida titularidade ou papel RBAC via `authorizeBucketRead` (bloqueando anônimos/terceiros com 401/403) e emite **Signed URL temporária HMAC-SHA256** (`createSignedDownloadUrl`).

---

## 5. Comandos de Operação

### 5.1. Validação Automatizada (Suíte Completa Etapa 07B)
```bash
npm run migrate:storage:test
```

### 5.2. Simulação Sintética Completa (PGlite + Buckets Locais Isolados)
```bash
npm run migrate:storage:synthetic
```

### 5.3. Dry-Run de Auditoria (Sem Escrita no Destino)
```bash
STAGING_SUPABASE_URL="https://<staging-ref>.supabase.co" \
npm run migrate:storage:staging -- \
  --backup ./backups/firebase-YYYYMMDD-HHMMSS \
  --report-dir ./tmp/storage-dry-run \
  --dry-run
```

### 5.4. Migração Autorizada para Staging Supabase (com Checkpoint e Retomada)
```bash
STAGING_SUPABASE_URL="https://<staging-ref>.supabase.co" \
STAGING_SUPABASE_SERVICE_ROLE_KEY="<service-role-key-staging>" \
STAGING_DATABASE_URL="postgresql://..." \
npm run migrate:storage:staging -- \
  --backup ./backups/firebase-YYYYMMDD-HHMMSS \
  --report-dir ./tmp/storage-staging-run \
  --confirm-staging
```

### 5.5. Retomada após Interrupção ou Sincronização Incremental (Delta)
```bash
# Retomar execução interrompida a partir do checkpoint:
npm run migrate:storage:staging -- \
  --backup ./backups/firebase-YYYYMMDD-HHMMSS \
  --report-dir ./tmp/storage-staging-run \
  --resume \
  --confirm-staging

# Migrar apenas arquivos criados/alterados após uma data UTC (delta pré-cutover):
npm run migrate:storage:staging -- \
  --backup ./backups/firebase-delta-YYYYMMDD \
  --report-dir ./tmp/storage-staging-delta \
  --since 2026-04-01T00:00:00.000Z \
  --confirm-staging
```

---

## 6. Limitações Conhecidas e Próximos Passos (Cutover)

1. **Execução remota contra Supabase real**: requer credenciais de um projeto Supabase de staging isolado (`STAGING_SUPABASE_URL`, `STAGING_SUPABASE_SERVICE_ROLE_KEY` e `STAGING_DATABASE_URL`), não presentes no ambiente de desenvolvimento local.
2. **Referências em campos de texto livre / observações**: apenas colunas estruturadas de mídia/URL e o JSONB `institutional_settings.settings_payload` são reescritos automaticamente; links legados colados manualmente em observações de texto livre continuam suportados sob demanda via `resolveLegacyStorageReference`.
3. **Deduplicação intra-bucket**: dois arquivos diferentes com conteúdo idêntico (mesmo SHA-256) dentro do **mesmo bucket** compartilham um único objeto físico canônico (evitando duplicação de armazenamento), mantendo ambos os caminhos legados mapeados independentemente em `legacy_firebase_mappings`. Arquivos idênticos em buckets distintos (ex.: um público e um privado) são mantidos fisicamente separados para preservar o isolamento de acesso.
