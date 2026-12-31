# ETAPA 02A — Procedimento de Backup Integral | LA PALLYRA 2027

**Ambiente oficial de origem:**
- **Projeto Firebase:** `gen-lang-client-0841512066`
- **Banco Firestore:** `ai-studio-c4cc2b71-da7b-4f2b-a88e-7badffe10d83`
- **Bucket Storage:** `gen-lang-client-0841512066.firebasestorage.app`

> **Regra de segurança:** Nunca versione a pasta `backups/`, arquivos `.ndjson`, metadados do Auth, objetos do Storage ou arquivos de credenciais no GitHub. Todos os artefatos abaixo estão bloqueados no `.gitignore`.

---

## 1. Permissões IAM Mínimas (Somente Leitura)

Conceda exclusivamente papéis de leitura à conta executora (ou Cloud Shell / máquina confiável):
- `roles/datastore.viewer` — leitura de coleções, documentos e subcoleções do Firestore.
- `roles/storage.objectViewer` — listagem e download dos arquivos públicos e privados do bucket.
- `roles/firebaseauth.viewer` — leitura de metadados de usuários (UID, e-mail, provedores, claims).

*(Não utilize Owner nem Editor.)*

---

## 2. Pré-verificação e Execução Manual (Ambiente Autorizado)

1. Autentique-se com Application Default Credentials (sem baixar chave JSON permanente quando possível):
   ```bash
   gcloud auth application-default login
   gcloud config set project gen-lang-client-0841512066
   ```
2. Confirme que os scripts reconhecem o ambiente sem tocar no banco:
   ```bash
   npm run backup:dry-run
   ```
3. Execute o **backup integral de referência** em um destino privado e criptografado (fora do repositório Git):
   ```bash
   npm run backup:export -- --output /caminho/privado/lapallyra-backup-base
   ```
   *(Registre o campo `referenceTimestampUtc` gravado no `manifest.json`.)*
4. Execute a **validação offline de integridade**:
   ```bash
   npm run backup:verify -- /caminho/privado/lapallyra-backup-base
   ```
   Confirme `"passed": true` no `verification-report.json`.
5. **Snapshot de código-fonte e versão do GitHub:**
   ```bash
   git rev-parse HEAD
   git bundle create /caminho/privado/lapallyra-repo.bundle --all
   ```
6. **Criptografia em repouso (recomendada antes de armazenamento em nuvem privada):**
   ```bash
   tar -czf - -C /caminho/privado lapallyra-backup-base | gpg --symmetric --cipher-algo AES256 -o /caminho/privado/lapallyra-backup-base.tar.gz.gpg
   ```

---

## 3. Sincronização Incremental (Delta antes do Cutover)

Enquanto o Firebase permanecer ativo após o backup base, capture apenas as alterações realizadas depois do `referenceTimestampUtc`:

```bash
npm run backup:export -- --since <referenceTimestampUtc> --output /caminho/privado/lapallyra-backup-delta-01
npm run backup:verify -- /caminho/privado/lapallyra-backup-delta-01
```

Documentos sem carimbo de data (`updateTime`/`createTime`/`updatedAt`/`createdAt`) são mantidos de forma conservadora para evitar perda silenciosa.

---

## 4. Observações sobre Exportação de Autenticação e Regras

- Contas Google/OAuth preservam integralmente `uid`, `email`, `emailVerified`, provedores e `customClaims`.
- Se existirem contas com e-mail/senha, exporte os hashes scrypt separadamente via Firebase CLI (`firebase auth:export`) para um destino criptografado fora do GitHub.
- O script copia automaticamente `firestore.rules`, `storage.rules`, `firestore.indexes.json`, `firebase-blueprint.json`, `firebase.json`, `package.json`, `package-lock.json`, `vercel.json`, `vite.config.ts` e `tsconfig.json`.
- Para comparar as regras **efetivamente publicadas** com os arquivos locais, consulte o Console do Firebase (Firestore Rules / Storage Rules) antes do cutover.

---

## 5. Limite de Execução Atual

No ambiente de preview/AI Studio não existem credenciais IAM autorizadas para leitura de Firestore/Storage/Auth em produção. Portanto, **nenhuma exportação real de produção foi executada nesta etapa**. Os scripts estão **preparados e testados com dados sintéticos** (`npm run backup:test`).
