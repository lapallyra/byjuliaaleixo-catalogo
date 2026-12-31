# ETAPA 08C — Transparência, Compactação e Segurança de Imagens

## 1. Causas Raiz Comprovadas

1. **Conversão forçada para WebP no Admin (`apps/admin/src/services/firebaseStorageService.ts`)**: a rotina anterior `compressImage` forçava `fileType: "image/webp"`, `maxSizeMB: 0.5` e `maxWidthOrHeight: 1200` e renomeava **todos** os envios (logomarca, isotipo, produtos, kits, adicionais, campanhas, coleções, banners e fotos institucionais) para `.webp`, sem detectar transparência PNG nem validar preservação do canal alfa após a compressão.
2. **Processamento duplicado e desconectado no Site (`apps/site/src/utils/siteImageCompression.ts`)**: o site não compartilhava o mesmo motor de processamento com o admin e não fazia verificação pixel-a-pixel pós-processamento.
3. **Divergência de limites de upload entre camadas**:
   - Frontend Admin limitava em `5 MB`.
   - `apps/api/src/db/rlsCatalog.ts` permitia `25 MB` para personalizações via Signed Upload, `10 MB` para `public-catalog`/`public-media` e `25 MB` para `private-documents`.
   - `apps/api/src/routes/api.ts` tinha `storageRawParser` em `25mb`.
   - `apps/api/src/controllers/storageController.ts` não aplicava o limite de `5 MB` para `x-upload-purpose: personalization`.
4. **Risco de autorização em deduplicação privada (`scripts/storage-migration/migrator.ts`)**: `canonicalByBucketSha` deduplicava blobs com SHA-256 idêntico mesmo dentro de buckets privados (`private-personalization` e `private-documents`), podendo associar dois titulares distintos ao mesmo caminho canônico.
5. **Conferência visual mascarada no Admin**: pré-visualizações usavam fundos sólidos (`bg-white` / `bg-slate-50`), dificultando perceber imagens achatadas com fundo opaco.

## 2. Alterações Implementadas

### Processamento Centralizado (SITE + ADMIN)
- **`packages/domain-rules/src/imageProcessing.ts`** (novo) e **`packages/domain-rules/src/index.ts`**:
  - Módulo único em TypeScript puro / Web APIs compatível com navegador e Node.js.
  - Inspeção binária por magic bytes (`inspectImageBinary`), bloqueando SVG/HTML/XML/scripts e detectando canal alfa PNG (`colorType 4/6` e chunk `tRNS`), WebP (`VP8X`/`VP8L`/`ALPH`) e dimensões JPEG (`SOF*`).
  - Decisão única (`decideImageProcessingStrategy`): preserva PNG/WebP transparente byte a byte, mantém QR Code PIX térmico estritamente em PNG sem perda, e restringe conversão para WebP exclusivamente a imagens opacas em fluxos que autorizem explicitamente (`allowWebpConversion: true`).
  - Comparação pixel-a-pixel pós-processamento (`analyzeRgbaAlpha` + `compareRgbaAlphaPreservation`): valida preservação de pixels totalmente transparentes (`alpha = 0`) e semitransparentes/anti-aliasing (`0 < alpha < 255`), recusando qualquer derivada achatada.
  - Limites oficiais exportados em `IMAGE_PURPOSE_LIMITS_BYTES`:
    - `personalization`: **5 MB** (`5.242.880` bytes)
    - `thermal_pix_qr`: **2 MB** (`2.097.152` bytes, apenas `image/png`)
    - `general_media`: **20 MB** (`20.971.520` bytes)

### Aplicação Global no SITE e ADMIN
- **`apps/site/src/utils/siteImageCompression.ts`**: delegado integralmente para `processImageForUpload` (`purpose: "personalization"`, `allowWebpConversion: false`, até `5 MB`).
- **`apps/admin/src/services/firebaseStorageService.ts`**: `processAdminImage` / `compressImage` delegam para `processImageForUpload`; `uploadImage` valida limites (`20 MB` para mídias gerais/PDF, `5 MB` personalizações, `2 MB` PIX térmico PNG), envia `X-Upload-Purpose` e mantém o MIME real do arquivo.
- **`apps/admin/src/admin.css`**: criada a classe utilitária `.admin-checkerboard-bg` (xadrez suave `#FFFFFF` / `#EAE4D7`).
- **`apps/admin/src/components/Admin/ImageUpload.tsx`**: validação centralizada, `accept` restrito, processamento seguro sem perda de alfa, fundo quadriculado na prévia e indicador de transparência preservada.
- **`apps/admin/src/components/Admin/ProductGalleryManager.tsx`**: limite padronizado em `20 MB`, uso de `processAdminImage` e fundo quadriculado (`.admin-checkerboard-bg`) na prévia principal e nas miniaturas.
- **`apps/admin/src/components/Admin/MediaCenterTab.tsx`**: validação de tipo/limite (`20 MB` imagens PNG/JPEG/WEBP e PDFs), processamento via `processAdminImage`, persistência de formato/tamanho/dimensões reais pós-processamento e fundo quadriculado na grade, lista e painel de detalhes.
- **`apps/admin/src/components/Admin/SettingsTab.tsx`**: fundo quadriculado no modal de ajuste de posição/escala da logomarca (cobrindo também logomarca, isotipo, banner checkout e foto institucional via `<ImageUpload>`).
- **`apps/admin/src/components/Admin/KitsTab.tsx`**: removidos imports não utilizados (`uploadImage`, `compressImage`); o cadastro segue usando `<ImageUpload>`.
- **QR Code PIX Térmico (`ThermalPixQrSettings.tsx` / `pixQrValidation.ts`)**: mantido intencionalmente o fundo branco sólido (`#FFFFFF`) na pré-visualização e na geração térmica para garantir contraste de leitura em impressoras térmicas 58 mm.

### Limites, Segurança, Quarentena e Autorização Individual
- **`apps/api/src/db/rlsCatalog.ts`**: `PURPOSE_SIZE_LIMITS_BYTES` e os 4 buckets padronizados para `2 MB` (PIX térmico PNG), `5 MB` (personalizações, inclusive Signed Upload) e `20 MB` (catálogo público, mídias públicas, admin e documentos privados).
- **`apps/api/src/routes/api.ts`**: `storageRawParser` alinhado para `limit: "20mb"`.
- **`apps/api/src/controllers/storageController.ts`**: aplica `X-Upload-Purpose` com limites exatos (`2 MB` / `5 MB` / `20 MB`), rejeita PDF em personalizações e não-PNG em PIX térmico, salva `purpose`, `width`, `height`, `dimensions`, `hasAlpha`, `preservesAlpha`, `alphaVerified` e `sha256` nos metadados e retorna `alphaVerified: true`.
- **`apps/api/src/controllers/personalizationFileController.ts`**: reutiliza `inspectBinaryMagicBytes` e `PURPOSE_SIZE_LIMITS_BYTES.personalizationProxyMaxBytes` (`5 MB`), gravando `width`, `height`, `dimensions`, `hasAlpha`, `preservesAlpha` e `sha256` no Storage, no registro do banco e na resposta.
- **`scripts/storage-migration/migrator.ts`**: deduplicação por SHA-256 desabilitada para buckets privados (`!classification.isPrivate`), garantindo caminho próprio e autorização individual por arquivo/titular em `private-personalization` e `private-documents`.
- **`scripts/db/test-rls-storage.ts`** e **`scripts/db/test-api-hardening.ts`**: asserções atualizadas para os limites aprovados (`5 MB` personalização e `20 MB` documentos privados).

## 3. Validações Executadas (`npm run test:etapa08c`)

Arquivo criado: `scripts/test-etapa-08c-images.ts` (adicionado ao `package.json` como `test:etapa08c`).

| Suíte | Cenários Cobertos | Resultado |
|---|---|---|
| 1. Processamento & Alfa | PNG transparente (RGBA), PNG alfa parcial (`alpha=128`), PNG com bordas anti-aliasing (`0/32/96/160/224/255`), PNG opaco (RGB), WebP com alfa (`VP8X`/`ALPH`), WebP opaco, JPEG, bloqueio de SVG/HTML e falha imediata quando alfa é achatado | ✅ PASS |
| 2. Limites Globais | `5 MB` personalizações, `2 MB` PIX térmico PNG, `20 MB` mídias gerais em `domain-rules`, `rlsCatalog` e controllers | ✅ PASS |
| 3. Provider Firebase Storage | Upload byte a byte (`Buffer.compare === 0` + `sha256`), metadados `hasAlpha`/`alphaVerified`, rejeição PIX `> 2 MB` (`413`), rejeição JPEG em slot PIX (`400`), rejeição SVG disfarçado (`400`), rejeição personalização `> 5 MB` (`413`), rejeição mídia geral `> 20 MB` (`413`) | ✅ PASS |
| 4. Provider Supabase Storage | Signed Upload em quarentena `pending/`, rejeição personalização `> 5 MB` (`413`), bloqueio de confirmação/leitura cruzada (`UPLOAD_OWNER_MISMATCH` / `403`), promoção byte a byte preservando alfa, rejeição PIX `> 2 MB` / JPEG, e isolamento individual sem deduplicação cruzada em buckets privados | ✅ PASS |
| 5. Auditoria Read-Only PNG | Varredura sem alteração dos PNGs empacotados em `apps/admin/public/icons/` e `apps/site/public/assets/aistudio/` | ✅ PASS |

### Demais Suítes de Regressão e Builds
- `npm run test:etapa08c`: **5/5 OK**
- `npm run db:test:rls`: **7/7 OK**
- `npm run security:test`: **PASS**
- `npm run migrate:storage:test`: **10/10 OK**
- `npm run test:etapa08a` (`firebase` + `postgres`): **100% VERDE**
- `npm run test:etapa08b` (`firebase` + `postgres`): **100% VERDE**
- `npm run check:identity`: **PASS** (0 regressões)
- `npm run build:site`, `npm run build:admin`, `npm run build:api`: **OK**
- `compile_applet` e `lint_applet`: validados ao final da entrega.

## 4. Auditoria Read-Only de PNGs Existentes (Empacotados)

Nenhuma imagem existente foi modificada ou excluída. O ambiente publicado (`DATA_SOURCE_MODE=firebase`) foi preservado intacto.

- **27 PNGs com canal alfa preservado** em `apps/site/public/assets/aistudio/` (`image_05976ef1.png` até `image_fe77ef3e.png`).
- **7 PNGs opacos (sem canal alfa)**:
  - `apps/admin/public/icons/apple-touch-icon.png` (180x180) — ícone PWA (opaco intencional)
  - `apps/admin/public/icons/icon-192.png` (192x192) — ícone PWA (opaco intencional)
  - `apps/admin/public/icons/icon-512.png` (512x512) — ícone PWA (opaco intencional)
  - `apps/admin/public/icons/icon-maskable-512.png` (512x512) — ícone maskable PWA (opaco intencional)
  - `apps/site/public/assets/aistudio/image_01d4825b.png` (1361x932) — conferir se originalmente possuía transparência
  - `apps/site/public/assets/aistudio/image_3b684a2e.png` (657x793) — conferir se originalmente possuía transparência
  - `apps/site/public/assets/aistudio/image_ee9e6c85.png` (1358x926) — conferir se originalmente possuía transparência

> **Ação recomendada para mídias antigas**: imagens já enviadas anteriormente pelo painel Admin para o Firebase Storage que foram convertidas em `.webp` sem alfa **não** recuperam a transparência retroativamente; após esta correção, basta reenviá-las com os PNGs originais transparentes para preservação integral.

## 5. Garantias de Segurança Aplicadas

- Validação real por magic bytes no frontend e backend, bloqueando SVG, HTML, XML e scripts disfarçados como imagem.
- Limites padronizados independentemente do método de envio (proxy ou Signed Upload): `5 MB` para personalizações, `2 MB` para QR Code PIX térmico PNG e `20 MB` para mídias gerais.
- Quarentena privada (`pending/`), validação de titularidade antes da promoção/leitura e desativação de deduplicação cruzada em buckets privados para preservar autorização individual por arquivo.
